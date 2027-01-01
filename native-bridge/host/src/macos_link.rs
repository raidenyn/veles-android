//! Portable link-lifecycle logic of the macOS adapter (OTP-24 Task 7 review fixes): the
//! decisions `src/macos.rs` makes around the CoreBluetooth calls, factored out so they run — and
//! are tested against the real admission gate, ingress and a fault-injecting OS model — on any
//! host. Nothing here touches an OS API; `macos.rs` supplies [`OsLink`] / [`Clock`] and the
//! notification items.
//!
//! - **Notification path**: the (patched, loss-aware) transport yields [`Notification`] items;
//!   data is admitted through the [`AdmissionGate`], while a transport error — including the
//!   explicit overflow gap — or an ended stream is a [`Notification::Lost`] that ends the link
//!   through the gate's exactly-once terminal. No later fragment is admitted after it.
//! - **Release**: [`release`] counts only an authoritative native completion — the OS
//!   acknowledging the disconnect, a native completion already observed (`didFailToConnect`,
//!   the delegate's disconnect event), or a completion the OS delivered after this link's
//!   connect was issued ([`LinkLedger`]): a disconnect or failed-connect callback for this
//!   phone, or a state callback below powered-on. Those callbacks are the OS itself reporting
//!   the end of the link, not a state poll: each is counted on the queue that issues the
//!   connects, so it can never release a link newer than itself. A state poll is never
//!   evidence: a pending connect whose cancellation is neither acknowledged nor ended by one of
//!   them, an unavailable adapter or an exhausted budget is NOT a release (fence kept, identity
//!   registered, nothing announced).
//! - **Isolation**: [`spawn_isolated`] gives every scan and link its own thread, so a wedged
//!   synchronous native call blocks only its own worker.

use std::collections::HashMap;
use std::future::{Future, poll_fn};
use std::pin::{Pin, pin};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::task::{Context, Poll, Waker};
use std::time::Duration;

use crate::admission::{AdmissionGate, Push, STAGED_DATA_EVENTS_MAX};
use crate::backend::{BackendEvent, Failure, Token};
use crate::buffer::Payload;
use crate::macos_map::{OsError, classify};

/// One item of a link's notification stream.
#[derive(Debug, PartialEq, Eq)]
pub enum Notification {
    Data(Vec<u8>),
    /// The stream errored (OS error, disconnect, or the explicit overflow gap) or ended: the
    /// link can no longer be trusted to carry an intact byte stream.
    Lost,
}

/// How the link loop continues after one item.
#[derive(Debug, PartialEq, Eq)]
pub enum Flow {
    Continue,
    /// The link ended through the gate's single terminal; leave the loop.
    Ended,
}

/// The one terminal for a lost stream: a safe `LinkLost` once `Connected` was announced, a
/// retryable `ConnectFailed` before.
pub fn loss_terminal(conn: Token, announced: bool) -> Option<BackendEvent> {
    Some(if announced {
        BackendEvent::LinkLost { conn }
    } else {
        BackendEvent::ConnectFailed {
            conn,
            failure: Failure::new("subscribe", true),
        }
    })
}

/// Admits one live item. A loss, or data the gate could not admit in order, ends the link via
/// [`AdmissionGate::terminate`], which suppresses any second terminal.
pub fn on_update(gate: &AdmissionGate, conn: Token, item: Notification) -> Flow {
    match item {
        Notification::Data(bytes) => {
            let pushed = gate.push(BackendEvent::Fragment {
                conn,
                bytes: Payload::new(bytes),
            });
            if pushed == Push::Failed {
                gate.terminate(|announced| loss_terminal(conn, announced));
                return Flow::Ended;
            }
            Flow::Continue
        }
        Notification::Lost => {
            gate.terminate(|announced| loss_terminal(conn, announced));
            Flow::Ended
        }
    }
}

/// Result of draining what already arrived between the subscription and `Connected`.
#[derive(Debug, PartialEq, Eq)]
pub enum Preopen {
    /// Open the gate: staged items (if any) follow `Connected` in order.
    Open,
    /// The stream was lost before `Connected`: the gate already ended the link with its one
    /// terminal; do not open it and do not poll the stream again.
    Ended,
}

/// Drains already-ready notifications (`next` returns `Poll::Pending` when none is ready) into
/// the gate's bounded staging. A loss ends the link here, once; staging overflow stops the drain
/// and is failed closed by `AdmissionGate::open`. Upstream (bluest's independent 16-slot
/// per-peripheral buffer) can never hold more than 16 ready items without having overflowed
/// already — which is a loss — so the staging bound is not the effective limit of this drain;
/// it is harmless only because subscribe → drain takes microseconds.
pub fn drain_preopen(
    gate: &AdmissionGate,
    conn: Token,
    mut next: impl FnMut() -> Poll<Notification>,
) -> Preopen {
    for _ in 0..STAGED_DATA_EVENTS_MAX {
        match next() {
            Poll::Pending => break,
            Poll::Ready(Notification::Lost) => {
                gate.terminate(|announced| loss_terminal(conn, announced));
                return Preopen::Ended;
            }
            Poll::Ready(Notification::Data(bytes)) => {
                let pushed = gate.push(BackendEvent::Fragment {
                    conn,
                    bytes: Payload::new(bytes),
                });
                if pushed == Push::Failed {
                    break; // `open` fails the link closed on the latched overflow
                }
            }
        }
    }
    Preopen::Open
}

// ---- link ends and power losses ---------------------------------------------------------------------

/// Counts the state callbacks below powered-on, and the connects and link ends the OS reported for
/// each phone, and wakes whoever waits for the next one. One per process, like the central manager.
#[derive(Debug, Default)]
pub struct LinkLedger {
    state: Mutex<LedgerState>,
}

#[derive(Debug, Default)]
struct LedgerState {
    losses: u64,
    /// Counts per link. A link is known from its first issued connect.
    links: HashMap<String, LinkCounts>,
    /// Numbers the issued connects; it never restarts, so a forgotten link's numbers stay unique.
    issues: u64,
    next_waiter: u64,
    waiting: Vec<(u64, Waker)>,
}

#[derive(Clone, Copy, Debug, Default)]
struct LinkCounts {
    connects: u64,
    ends: u64,
    /// The newest connect issued to the link.
    issue: u64,
    /// The error kind of a failed connect since that issue.
    failure: Option<OsError>,
}

/// One connect as it was when it was issued: its phone and the counts.
#[derive(Debug, Default)]
pub struct ConnectMark(OnceLock<Issued>);

#[derive(Debug)]
struct Issued {
    link: String,
    losses: u64,
    counts: LinkCounts,
    issue: u64,
}

impl ConnectMark {
    pub fn is_issued(&self) -> bool {
        self.0.get().is_some()
    }
}

impl LedgerState {
    fn counts(&self, link: &str) -> LinkCounts {
        self.links.get(link).copied().unwrap_or_default()
    }

    /// Whether the OS reported a loss, or an end of its phone, after `mark` was set.
    fn ended(&self, mark: &ConnectMark) -> bool {
        mark.0.get().is_some_and(|at| {
            self.losses > at.losses || self.counts(&at.link).ends > at.counts.ends
        })
    }

    /// What became of the connect of `mark`, when anything was recorded after it was set. A loss
    /// outranks an end, and an end outranks the connect it follows.
    fn connect_result(&self, mark: &ConnectMark) -> Option<ConnectResult> {
        let at = mark.0.get()?;
        let now = self.counts(&at.link);
        if self.losses > at.losses {
            Some(ConnectResult::RadioOff)
        } else if now.ends > at.counts.ends {
            Some(ConnectResult::Ended(
                now.failure.unwrap_or(OsError::ConnectionFailed),
            ))
        } else {
            (now.connects > at.counts.connects).then_some(ConnectResult::Connected)
        }
    }

    /// Ready with what `found` sees; else keeps one waiter under `id` for the next record.
    fn wait_for<T>(
        &mut self,
        id: &mut Option<u64>,
        cx: &Context<'_>,
        found: impl FnOnce(&Self) -> Option<T>,
    ) -> Poll<T> {
        if let Some(value) = found(self) {
            return Poll::Ready(value);
        }
        let id = *id.get_or_insert_with(|| {
            self.next_waiter += 1;
            self.next_waiter
        });
        match self.waiting.iter_mut().find(|(other, _)| *other == id) {
            Some((_, waker)) => waker.clone_from(cx.waker()),
            None => self.waiting.push((id, cx.waker().clone())),
        }
        Poll::Pending
    }

    /// Records one more callback of a known link; `false` for a link without an issued connect.
    fn count(&mut self, link: &str, add: impl FnOnce(&mut LinkCounts)) -> bool {
        self.links.get_mut(link).map(add).is_some()
    }
}

impl LinkLedger {
    fn state(&self) -> MutexGuard<'_, LedgerState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Counts one native completion and wakes every waiter; `count` returns `false` when it
    /// counted nothing.
    fn record(&self, count: impl FnOnce(&mut LedgerState) -> bool) {
        let woken = {
            let mut state = self.state();
            if !count(&mut state) {
                return;
            }
            std::mem::take(&mut state.waiting)
        };
        for (_, waker) in woken {
            waker.wake();
        }
    }

    /// Only the CoreBluetooth state callback may call this: it is the native completion that
    /// releases every connect marked before it.
    pub fn record_loss(&self) {
        self.record(|state| {
            state.losses += 1;
            true
        });
    }

    /// Only the CoreBluetooth callbacks that end one link (a disconnect, a failed connect through
    /// [`LinkLedger::record_connect_failure`]) may call this: it is the native completion that releases every connect to `link` marked before
    /// it. A link that never had a connect issued is ignored.
    pub fn record_end(&self, link: &str) {
        self.record(|state| state.count(link, |counts| counts.ends += 1));
    }

    /// Only the CoreBluetooth failed-connect callback may call this: [`LinkLedger::record_end`]
    /// that also keeps the kind of the error for the connect's result.
    pub fn record_connect_failure(&self, link: &str, error: OsError) {
        self.record(|state| {
            state.count(link, |counts| {
                counts.ends += 1;
                counts.failure = Some(error);
            })
        });
    }

    /// Only the CoreBluetooth connected callback may call this. A link that never had a connect
    /// issued is ignored.
    pub fn record_connect(&self, link: &str) {
        self.record(|state| state.count(link, |counts| counts.connects += 1));
    }

    /// Only the CoreBluetooth queue block that issues the connect may call this, so that each
    /// connect is wholly before or wholly after each callback. A second call keeps the first
    /// counts.
    pub fn mark_issued(&self, link: &str, mark: &ConnectMark) {
        let mut state = self.state();
        if mark.is_issued() {
            return;
        }
        state.issues += 1;
        let issue = state.issues;
        let entry = state.links.entry(link.to_owned()).or_default();
        entry.issue = issue;
        entry.failure = None;
        let counts = *entry;
        let _ = mark.0.set(Issued {
            link: link.to_owned(),
            losses: state.losses,
            counts,
            issue,
        });
    }

    /// [`Self::mark_issued`], unless the operation was cancelled while the block waited for the
    /// queue. `false` means that the block must not issue the connect. Only that block may call
    /// this.
    pub fn mark_issued_unless(
        &self,
        link: &str,
        mark: &ConnectMark,
        cancelled: impl FnOnce() -> bool,
    ) -> bool {
        if cancelled() {
            return false;
        }
        self.mark_issued(link, mark);
        true
    }

    /// Drops the record of `link` once the release of the connect of `mark` is confirmed, unless a
    /// newer connect to it was issued. An unset mark forgets nothing.
    pub fn forget(&self, link: &str, mark: &ConnectMark) {
        let Some(at) = mark.0.get() else {
            return;
        };
        let mut state = self.state();
        if state.counts(link).issue == at.issue {
            state.links.remove(link);
        }
    }

    /// Number of links with a record.
    pub fn links(&self) -> usize {
        self.state().links.len()
    }

    /// Ready once a loss, or an end of its phone, was recorded after `mark` was set; never for an
    /// unset mark.
    pub fn ended_since<'a>(&'a self, mark: &'a ConnectMark) -> EndedSince<'a> {
        EndedSince {
            ledger: self,
            mark,
            id: None,
        }
    }

    /// Ready with the first of a loss, an end of its phone, or its connect, recorded after `mark`
    /// was set; never for an unset mark.
    pub fn connected_since<'a>(&'a self, mark: &'a ConnectMark) -> ConnectedSince<'a> {
        ConnectedSince {
            ledger: self,
            mark,
            id: None,
        }
    }

    fn forget_waiter(&self, id: Option<u64>) {
        if let Some(id) = id {
            self.state().waiting.retain(|(other, _)| *other != id);
        }
    }

    /// Number of registered waiters.
    pub fn waiting(&self) -> usize {
        self.state().waiting.len()
    }
}

/// The future of [`LinkLedger::ended_since`]. Dropping it removes its waiter.
#[derive(Debug)]
#[must_use = "does nothing unless polled"]
pub struct EndedSince<'a> {
    ledger: &'a LinkLedger,
    mark: &'a ConnectMark,
    id: Option<u64>,
}

impl Future for EndedSince<'_> {
    type Output = ();

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        let (ledger, mark) = (self.ledger, self.mark);
        ledger
            .state()
            .wait_for(&mut self.id, cx, |state| state.ended(mark).then_some(()))
    }
}

impl Drop for EndedSince<'_> {
    fn drop(&mut self) {
        self.ledger.forget_waiter(self.id);
    }
}

/// What became of one connect.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnectResult {
    Connected,
    /// The connect failed or the link already ended, with the kind of the failure.
    Ended(OsError),
    RadioOff,
}

impl ConnectResult {
    /// The connect's success, or the bounded failure that the phone's `connect` is answered with.
    pub fn outcome(self) -> Result<(), Failure> {
        let error = match self {
            Self::Connected => return Ok(()),
            Self::Ended(error) => error,
            Self::RadioOff => OsError::AdapterUnavailable,
        };
        Err(classify(error, "gatt_connect"))
    }
}

/// The future of [`LinkLedger::connected_since`]. Dropping it removes its waiter.
#[derive(Debug)]
#[must_use = "does nothing unless polled"]
pub struct ConnectedSince<'a> {
    ledger: &'a LinkLedger,
    mark: &'a ConnectMark,
    id: Option<u64>,
}

impl Future for ConnectedSince<'_> {
    type Output = ConnectResult;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<ConnectResult> {
        let (ledger, mark) = (self.ledger, self.mark);
        ledger
            .state()
            .wait_for(&mut self.id, cx, |state| state.connect_result(mark))
    }
}

impl Drop for ConnectedSince<'_> {
    fn drop(&mut self) {
        self.ledger.forget_waiter(self.id);
    }
}

// ---- release ----------------------------------------------------------------------------------------

/// What the worker holds in the OS and must release.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Held {
    /// Nothing was acquired or no connect was ever issued, or the OS already completed the
    /// connection attempt unsuccessfully (`didFailToConnect`), or the OS itself reported the
    /// disconnect (the disconnect event the link loop received): an authoritative native
    /// completion has been observed. An end reported before the loop could receive it is counted
    /// by [`LinkLedger::record_end`] instead.
    Nothing,
    /// A connect was issued but never confirmed (cancelled, timed out or interrupted
    /// mid-flight). CoreBluetooth may give no completion for a cancelled pending connect, so this is
    /// released only if the OS acknowledges a disconnect, or reports an end of the link or a
    /// power loss.
    PendingConnect,
    /// The OS connection was established and no native disconnect was observed yet.
    Established,
}

/// What the worker holds, from what it saw: whether it `acquired` a device, whether the OS
/// reported the end, whether the connect succeeded and whether it was ever issued.
pub fn held_kind(acquired: bool, os_ended: bool, connected: bool, issued: bool) -> Held {
    if !acquired || os_ended {
        Held::Nothing
    } else if connected {
        Held::Established
    } else if issued {
        Held::PendingConnect
    } else {
        Held::Nothing
    }
}

/// What one link worker holds of its phone, from the connect's issue to the release. Its fields
/// change only through the steps below, so a connect cannot complete without the phone it is for.
#[derive(Debug)]
pub struct LinkHold<D> {
    device: Option<D>,
    /// The connect succeeded: the OS connection is established and must be disconnected.
    connected: bool,
    /// The OS itself reported the end: `didFailToConnect` for the connect, or the peripheral
    /// delegate's `didDisconnectPeripheral` for the link. An authoritative native completion —
    /// nothing is left to release. Never set from a state poll or from our own cancel.
    os_ended: bool,
    /// Set by the queue block that issued the connect; a reported end of the phone or a power
    /// loss after it releases the link.
    mark: Arc<ConnectMark>,
}

/// An issued connect that has no result yet. `G` cancels it when dropped.
#[derive(Debug)]
#[must_use = "dropping it cancels the connect"]
pub struct Attempt<G>(G);

impl<D> Default for LinkHold<D> {
    fn default() -> Self {
        Self {
            device: None,
            connected: false,
            os_ended: false,
            mark: Arc::default(),
        }
    }
}

impl<D: Clone> LinkHold<D> {
    /// The mark that the issuing queue block sets.
    pub fn mark(&self) -> Arc<ConnectMark> {
        Arc::clone(&self.mark)
    }

    /// Keeps the phone and then issues the connect: from the issue on a pending connect may
    /// exist, so the release must have the phone whatever happens next. A `cancelled` operation
    /// gets `None`: nothing is issued or kept. So does one that `issue` finds cancelled, by
    /// returning no guard: the phone is then kept with an unset mark, which leaves nothing to
    /// release.
    pub fn issue<G, E>(
        &mut self,
        device: &D,
        cancelled: bool,
        issue: impl FnOnce() -> Result<Option<G>, E>,
    ) -> Option<Result<Attempt<G>, E>> {
        if cancelled {
            return None;
        }
        self.device = Some(device.clone());
        issue().map(|guard| guard.map(Attempt)).transpose()
    }

    /// Takes the connect's result and hands the guard back. A radio that was powered off leaves
    /// the connect pending: the ledger's record of that loss releases it.
    pub fn completed<G>(&mut self, attempt: Attempt<G>, result: ConnectResult) -> G {
        match result {
            ConnectResult::Connected => self.connected = true,
            ConnectResult::Ended(_) => self.os_ended = true,
            ConnectResult::RadioOff => {}
        }
        attempt.0
    }

    /// Notes whether a link event was the OS reporting the end.
    pub fn saw_os_end(&mut self, ended: bool) {
        self.os_ended |= ended;
    }

    /// Hands out the phone to release, what is held of it and the connect's mark; `None` when no
    /// phone was acquired.
    pub fn take(&mut self) -> Option<(D, Held, Arc<ConnectMark>)> {
        let device = self.device.take()?;
        let held = held_kind(true, self.os_ended, self.connected, self.mark.is_issued());
        Some((device, held, self.mark()))
    }
}

/// Time source of the release operation (tokio in production, paused time in tests).
pub trait Clock {
    fn timeout<T: Send, F: Future<Output = T> + Send>(
        &self,
        duration: Duration,
        future: F,
    ) -> impl Future<Output = Option<T>> + Send;
}

/// The OS calls the release needs. They may block or never answer; [`release`] bounds them
/// with the [`Clock`] — which can only preempt a call that yields (see [`spawn_isolated`]).
pub trait OsLink {
    /// Acquire whatever is needed to talk to the OS (the adapter singleton); `false` = cannot.
    fn prepare(&self) -> impl Future<Output = bool> + Send;
    /// Issues the disconnect/cancel and resolves `true` only on the OS acknowledgement (the
    /// delegate's disconnect event for this peripheral).
    fn disconnect(&self) -> impl Future<Output = bool> + Send;
    /// Resolves once the OS reported an end of this link, or a power loss, after its connect was
    /// issued, and never otherwise ([`LinkLedger::ended_since`]).
    fn ended(&self) -> impl Future<Output = ()> + Send;
}

#[derive(Clone, Copy, Debug)]
pub struct ReleaseBudgets {
    /// Bounds the entire release, adapter acquisition included.
    pub whole: Duration,
    /// Bounds the wait for the acknowledgement inside `whole`.
    pub disconnect: Duration,
}

/// Resolves on the first native completion; a refused disconnect alone never resolves it.
async fn completion<O: OsLink + Sync>(os: &O) {
    let mut ended = pin!(os.ended());
    let mut disconnect = pin!(os.disconnect());
    let mut refused = false;
    poll_fn(|cx| {
        if ended.as_mut().poll(cx).is_ready() {
            return Poll::Ready(());
        }
        if !refused && let Poll::Ready(acknowledged) = disconnect.as_mut().poll(cx) {
            if acknowledged {
                return Poll::Ready(());
            }
            refused = true;
        }
        Poll::Pending
    })
    .await
}

/// Releases `held` and reports whether the release was OBSERVED. A release counts only through
/// an authoritative native completion: [`Held::Nothing`], the OS acknowledging the disconnect,
/// or the OS reporting an end of the link or a power loss after the connect ([`OsLink::ended`],
/// asked first, so that with one already reported no disconnect is issued). A state poll is never
/// evidence, so a pending connect whose cancellation is never acknowledged, an unavailable
/// adapter, an unanswered or failed disconnect with neither report, or an exhausted budget is
/// `false`: the caller must keep the target fenced, keep the closing identity registered and
/// announce nothing (the process-exit watchdog then fails the exit closed).
pub async fn release<O: OsLink + Sync, C: Clock + Sync>(
    os: &O,
    clock: &C,
    held: Held,
    budgets: ReleaseBudgets,
) -> bool {
    if held == Held::Nothing {
        return true;
    }
    clock
        .timeout(budgets.whole, async {
            os.prepare().await
                && clock
                    .timeout(budgets.disconnect, completion(os))
                    .await
                    .is_some()
        })
        .await
        .unwrap_or(false)
}

// ---- isolated workers ----------------------------------------------------------------------------------

/// Starts a worker on its OWN OS thread. Every native CoreBluetooth call a worker makes is
/// synchronous (`bluest` dispatches onto the CoreBluetooth serial queue and blocks the polling
/// thread until it returns), and an async timeout cannot preempt a poll that does not yield.
/// Giving each scan and each link a dedicated thread (with its own single-threaded runtime) means
/// a wedged call blocks only that worker: the core thread and every other worker keep running
/// and keep honoring their own deadlines. The wedged worker never finishes, so its release gate
/// is never announced and the process-wide `ShutdownComplete` is withheld — fail closed, never a
/// clean claim — until the runtime's independent exit watchdog ends the process. Returns the
/// spawn error without running `body`.
pub fn spawn_isolated(name: String, body: impl FnOnce() + Send + 'static) -> std::io::Result<()> {
    std::thread::Builder::new()
        .name(name)
        .spawn(body)
        .map(|_| ())
}
