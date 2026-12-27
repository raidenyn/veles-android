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
//!   the delegate's disconnect event), or a state callback below powered-on that the OS
//!   delivered after this link's connect was issued ([`PowerLedger`]). That callback is the OS
//!   itself reporting the end of every link and pending connect, not a state poll: it is counted
//!   on the queue that issues the connects, so it can never release a link newer than itself.
//!   A state poll is never evidence: a pending connect whose cancellation is neither
//!   acknowledged nor ended by that callback, an unavailable adapter or an exhausted budget is
//!   NOT a release (fence kept, identity registered, nothing announced).
//! - **Isolation**: [`spawn_isolated`] gives every scan and link its own thread, so a wedged
//!   synchronous native call blocks only its own worker.

use std::future::{Future, poll_fn};
use std::pin::{Pin, pin};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::task::{Context, Poll, Waker};
use std::time::Duration;

use crate::admission::{AdmissionGate, Push, STAGED_DATA_EVENTS_MAX};
use crate::backend::{BackendEvent, Failure, Token};
use crate::buffer::Payload;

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

// ---- power losses ----------------------------------------------------------------------------------

/// Counts the state callbacks below powered-on and wakes whoever waits for the next one. One per
/// process, like the central manager.
#[derive(Debug, Default)]
pub struct PowerLedger {
    state: Mutex<LedgerState>,
}

#[derive(Debug, Default)]
struct LedgerState {
    losses: u64,
    next_waiter: u64,
    waiting: Vec<(u64, Waker)>,
}

/// The number of losses at the moment one connect was issued.
#[derive(Debug, Default)]
pub struct ConnectMark(OnceLock<u64>);

impl ConnectMark {
    pub fn is_issued(&self) -> bool {
        self.0.get().is_some()
    }
}

impl PowerLedger {
    fn state(&self) -> MutexGuard<'_, LedgerState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Only the CoreBluetooth state callback may call this: it is the native completion that
    /// releases every connect marked before it.
    pub fn record_loss(&self) {
        let woken = {
            let mut state = self.state();
            state.losses += 1;
            std::mem::take(&mut state.waiting)
        };
        for (_, waker) in woken {
            waker.wake();
        }
    }

    /// Only the CoreBluetooth queue block that issues the connect may call this, so that each
    /// connect is wholly before or wholly after each state callback. A second call keeps the
    /// first count.
    pub fn mark_issued(&self, mark: &ConnectMark) {
        let losses = self.state().losses;
        let _ = mark.0.set(losses);
    }

    /// Ready once a loss was recorded after `mark` was set; never for an unset mark.
    pub fn lost_since<'a>(&'a self, mark: &'a ConnectMark) -> LostSince<'a> {
        LostSince {
            ledger: self,
            mark,
            id: None,
        }
    }

    /// Number of registered waiters.
    pub fn waiting(&self) -> usize {
        self.state().waiting.len()
    }
}

/// The future of [`PowerLedger::lost_since`]. Dropping it removes its waiter.
#[derive(Debug)]
#[must_use = "does nothing unless polled"]
pub struct LostSince<'a> {
    ledger: &'a PowerLedger,
    mark: &'a ConnectMark,
    id: Option<u64>,
}

impl Future for LostSince<'_> {
    type Output = ();

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        let ledger = self.ledger;
        let mut state = ledger.state();
        if self.mark.0.get().is_some_and(|&at| state.losses > at) {
            return Poll::Ready(());
        }
        let id = *self.id.get_or_insert_with(|| {
            state.next_waiter += 1;
            state.next_waiter
        });
        match state.waiting.iter_mut().find(|(other, _)| *other == id) {
            Some((_, waker)) => waker.clone_from(cx.waker()),
            None => state.waiting.push((id, cx.waker().clone())),
        }
        Poll::Pending
    }
}

impl Drop for LostSince<'_> {
    fn drop(&mut self) {
        if let Some(id) = self.id {
            self.ledger
                .state()
                .waiting
                .retain(|(other, _)| *other != id);
        }
    }
}

// ---- release ----------------------------------------------------------------------------------------

/// What the worker holds in the OS and must release.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Held {
    /// Nothing was acquired or no connect was ever issued, or the OS already completed the connection attempt unsuccessfully
    /// (`didFailToConnect`), or the OS itself reported the disconnect (`didDisconnectPeripheral`
    /// event): an authoritative native completion has been observed.
    Nothing,
    /// A connect was issued but never confirmed (cancelled, timed out or interrupted
    /// mid-flight). CoreBluetooth gives no completion for a cancelled pending connect, so this is
    /// released only if the OS acknowledges a disconnect or reports a power loss.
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
    /// Resolves once the OS reported a power loss after this link's connect was issued, and
    /// never otherwise ([`PowerLedger::lost_since`]).
    fn power_lost(&self) -> impl Future<Output = ()> + Send;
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
    let mut lost = pin!(os.power_lost());
    let mut disconnect = pin!(os.disconnect());
    let mut refused = false;
    poll_fn(|cx| {
        if lost.as_mut().poll(cx).is_ready() {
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
/// or the OS reporting a power loss after the connect ([`OsLink::power_lost`], asked first, so
/// that with a loss already reported no disconnect is issued). A state poll is never evidence,
/// so a pending connect whose cancellation is never acknowledged, an unavailable adapter, an
/// unanswered or failed disconnect without a power loss, or an exhausted budget is `false`: the caller must keep the target fenced, keep the closing identity
/// registered and announce nothing (the process-exit watchdog then fails the exit closed).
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
