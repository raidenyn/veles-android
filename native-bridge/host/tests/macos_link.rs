//! The macOS adapter's portable link-lifecycle logic (`macos_link`) against the REAL admission
//! gate and ingress, plus the whole-bounded release against a fault-injecting OS model.
//!
//! `macos.rs` (macOS only) feeds these same functions with CoreBluetooth items and calls; the
//! tests drive them with scripted items and calls. They are portable FIXTURES: they do not run
//! CoreBluetooth and are never physical evidence.

use std::collections::VecDeque;
use std::future::{Future, pending};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::task::{Context, Poll, Wake, Waker};
use std::time::{Duration, Instant};

use veles_ble_host::admission::{AdmissionGate, STAGED_DATA_EVENTS_MAX};
use veles_ble_host::backend::{BackendEvent, Failure};
use veles_ble_host::buffer::Payload;
use veles_ble_host::closejoin::{ReleaseGate, spawn_release_coordinator};
use veles_ble_host::fragment::LinkCapacity;
use veles_ble_host::ingress::{BackendEvents, BackendPop, BackendReceiver};
use veles_ble_host::macos_link::{
    Attempt, Clock, ConnectMark, ConnectResult, ConnectedSince, EndedSince, Flow, Held, LinkHold,
    LinkLedger, Notification, OsLink, Preopen, ReleaseBudgets, drain_preopen, held_kind, on_update,
    release, spawn_isolated,
};
use veles_ble_host::macos_map::OsError;

const CONN: u64 = 5;
const PHONE: &str = "phone-a";
const OTHER_PHONE: &str = "phone-b";

fn rig() -> (
    BackendEvents,
    BackendReceiver,
    std::sync::Arc<AdmissionGate>,
) {
    let (events, receiver) = BackendEvents::new();
    receiver.reserve_connection(CONN).unwrap();
    let gate = AdmissionGate::new(events.clone());
    (events, receiver, gate)
}

fn drain(receiver: &BackendReceiver) -> Vec<BackendEvent> {
    let mut out = Vec::new();
    while let BackendPop::Event(event) = receiver.pop_event(Some(Duration::ZERO)) {
        out.push(event);
    }
    out
}

fn names(events: &[BackendEvent]) -> Vec<String> {
    events
        .iter()
        .map(|event| match event {
            BackendEvent::Connected { .. } => "connected".into(),
            BackendEvent::Fragment { bytes, .. } => format!("frag{}", bytes.as_slice()[0]),
            BackendEvent::LinkLost { .. } => "lost".into(),
            BackendEvent::ConnectFailed { failure, .. } => {
                format!("connect_failed:{}", failure.stage)
            }
            other => format!("{other:?}"),
        })
        .collect()
}

fn open(gate: &AdmissionGate) -> bool {
    gate.open(
        BackendEvent::Connected {
            conn: CONN,
            capacity: LinkCapacity::MaxWriteWithoutResponse(512),
            platform_hint: None,
        },
        Some(BackendEvent::LinkLost { conn: CONN }),
    )
}

fn scripted(items: Vec<Notification>) -> impl FnMut() -> Poll<Notification> {
    let mut queue: VecDeque<Notification> = items.into();
    move || queue.pop_front().map_or(Poll::Pending, Poll::Ready)
}

// ---- notification path -------------------------------------------------------------------------------

#[test]
fn preopen_data_follows_connected_in_arrival_order() {
    let (_events, receiver, gate) = rig();
    let outcome = drain_preopen(
        &gate,
        CONN,
        scripted(vec![
            Notification::Data(vec![1]),
            Notification::Data(vec![2]),
        ]),
    );
    assert_eq!(outcome, Preopen::Open);
    assert!(drain(&receiver).is_empty(), "nothing before Connected");
    assert!(open(&gate));
    assert_eq!(names(&drain(&receiver)), ["connected", "frag1", "frag2"]);
    assert_eq!(
        on_update(&gate, CONN, Notification::Data(vec![3])),
        Flow::Continue
    );
    assert_eq!(names(&drain(&receiver)), ["frag3"]);
}

#[test]
fn a_stream_lost_before_open_ends_the_link_exactly_once() {
    let (_events, receiver, gate) = rig();
    // Data, then the stream ends/errs/overflows before `Connected`.
    let outcome = drain_preopen(
        &gate,
        CONN,
        scripted(vec![
            Notification::Data(vec![1]),
            Notification::Lost,
            Notification::Data(vec![9]),
        ]),
    );
    assert_eq!(outcome, Preopen::Ended);
    // The adapter then returns without opening: exactly one terminal, no Connected, no data.
    assert_eq!(names(&drain(&receiver)), ["connect_failed:subscribe"]);
    // Polling the ended stream again (a late loss, a repeated drain, the live path) adds nothing.
    assert_eq!(on_update(&gate, CONN, Notification::Lost), Flow::Ended);
    assert_eq!(
        on_update(&gate, CONN, Notification::Data(vec![2])),
        Flow::Continue
    );
    assert!(!open(&gate), "a terminated gate never opens");
    assert!(drain(&receiver).is_empty());
}

#[test]
fn a_loss_after_open_emits_one_terminal_and_no_later_fragment() {
    let (_events, receiver, gate) = rig();
    assert!(open(&gate));
    assert_eq!(
        on_update(&gate, CONN, Notification::Data(vec![1])),
        Flow::Continue
    );
    // The loss-aware transport reports an overflow gap as a loss: the link ends before any
    // later fragment is admitted, and a second loss never adds a second terminal.
    assert_eq!(on_update(&gate, CONN, Notification::Lost), Flow::Ended);
    assert_eq!(
        on_update(&gate, CONN, Notification::Data(vec![2])),
        Flow::Continue
    );
    assert_eq!(on_update(&gate, CONN, Notification::Lost), Flow::Ended);
    assert_eq!(names(&drain(&receiver)), ["connected", "frag1", "lost"]);
}

#[test]
fn a_loss_staged_by_the_preopen_gate_is_not_followed_by_a_second_one() {
    // The loss arrives through the gate callback path (not the drain) before open: `open`
    // flushes it once and the live loop's later loss is suppressed.
    let (_events, receiver, gate) = rig();
    gate.push(BackendEvent::LinkLost { conn: CONN });
    assert!(open(&gate));
    assert_eq!(on_update(&gate, CONN, Notification::Lost), Flow::Ended);
    let events = names(&drain(&receiver));
    assert_eq!(
        events.iter().filter(|e| *e == "lost").count(),
        1,
        "{events:?}"
    );
}

#[test]
fn preopen_burst_up_to_the_ingress_bound_is_admitted_whole_and_the_rest_stays_upstream() {
    let (_events, receiver, gate) = rig();
    let items = (0..STAGED_DATA_EVENTS_MAX as u8 + 4)
        .map(|n| Notification::Data(vec![n]))
        .collect();
    // The drain reads at most the staging size (48 = the per-link ingress event bound); what it
    // did not read stays queued upstream (macOS: in bluest's own bounded event channel).
    assert_eq!(drain_preopen(&gate, CONN, scripted(items)), Preopen::Open);
    assert!(open(&gate));
    let events = names(&drain(&receiver));
    // `Connected`, then the whole bounded prefix of the burst in order — no gap, no loss.
    assert_eq!(events[0], "connected");
    let frags: Vec<usize> = events[1..]
        .iter()
        .map(|e| e.strip_prefix("frag").unwrap().parse().unwrap())
        .collect();
    assert_eq!(
        frags,
        (0..STAGED_DATA_EVENTS_MAX).collect::<Vec<_>>(),
        "{events:?}"
    );
    assert!(!events.iter().any(|e| e == "lost"), "{events:?}");
}

/// Staging beyond the bound still fails closed (never a gap followed by later bytes): the gate
/// is pushed past its own bound directly, as a callback burst racing the open would.
#[test]
fn preopen_staging_beyond_the_bound_fails_the_link_closed_never_gapped() {
    let (_events, receiver, gate) = rig();
    for n in 0..STAGED_DATA_EVENTS_MAX as u8 + 4 {
        gate.push(BackendEvent::Fragment {
            conn: CONN,
            bytes: Payload::new(vec![n]),
        });
    }
    assert!(open(&gate));
    let events = names(&drain(&receiver));
    assert_eq!(events, ["connected", "lost"], "{events:?}");
    assert_eq!(
        on_update(&gate, CONN, Notification::Data(vec![1])),
        Flow::Continue
    );
    assert!(drain(&receiver).is_empty());
}

// ---- release ----------------------------------------------------------------------------------------------

/// Scripted OS: `ack` is what `disconnect` resolves to (`None` = the OS never answers, like a
/// cancelled pending connect that produces no native completion). Its connect is marked on
/// `ledger` at construction, so a loss recorded there afterwards is a power-off of the link.
struct Os {
    prepare: Option<bool>, // None = never answers
    ack: Option<bool>,
    disconnects: AtomicU32,
    ledger: Arc<LinkLedger>,
    mark: Arc<ConnectMark>,
}

impl Os {
    fn new(ack: Option<bool>) -> Self {
        Self::on(Arc::default(), ack)
    }

    fn on(ledger: Arc<LinkLedger>, ack: Option<bool>) -> Self {
        Self::linked(ledger, PHONE, ack)
    }

    fn linked(ledger: Arc<LinkLedger>, link: &str, ack: Option<bool>) -> Self {
        let mark = Arc::new(ConnectMark::default());
        ledger.mark_issued(link, &mark);
        Self {
            prepare: Some(true),
            ack,
            disconnects: AtomicU32::new(0),
            ledger,
            mark,
        }
    }
}

impl OsLink for Os {
    fn prepare(&self) -> impl Future<Output = bool> + Send {
        let prepare = self.prepare;
        async move {
            match prepare {
                Some(ok) => ok,
                None => pending().await,
            }
        }
    }
    fn disconnect(&self) -> impl Future<Output = bool> + Send {
        let (ack, disconnects) = (self.ack, &self.disconnects);
        async move {
            // Counted when first polled: a disconnect that was never started is not one.
            disconnects.fetch_add(1, Ordering::SeqCst);
            match ack {
                Some(ok) => ok,
                None => pending().await,
            }
        }
    }
    fn ended(&self) -> impl Future<Output = ()> + Send {
        self.ledger.ended_since(&self.mark)
    }
}

struct Tokio;

impl Clock for Tokio {
    async fn timeout<T: Send, F: Future<Output = T> + Send>(
        &self,
        duration: Duration,
        future: F,
    ) -> Option<T> {
        tokio::time::timeout(duration, future).await.ok()
    }
}

fn budgets() -> ReleaseBudgets {
    ReleaseBudgets {
        whole: Duration::from_secs(4),
        disconnect: Duration::from_secs(3),
    }
}

#[tokio::test(start_paused = true)]
async fn an_authoritative_native_completion_needs_no_further_release() {
    // `Held::Nothing` = nothing acquired, `didFailToConnect` or the delegate's disconnect event.
    let os = Os::new(None);
    assert!(release(&os, &Tokio, Held::Nothing, budgets()).await);
    assert_eq!(os.disconnects.load(Ordering::SeqCst), 0);
}

#[tokio::test(start_paused = true)]
async fn a_pending_connect_without_a_cancellation_acknowledgement_is_never_released() {
    // The cancelled pending connect produces no native completion: no ack, however long we
    // wait and whatever any state poll might say (there is no poll to consult any more).
    let os = Os::new(None);
    let started = tokio::time::Instant::now();
    assert!(!release(&os, &Tokio, Held::PendingConnect, budgets()).await);
    assert_eq!(os.disconnects.load(Ordering::SeqCst), 1);
    assert_eq!(
        started.elapsed(),
        budgets().disconnect,
        "bounded by the ack budget"
    );
}

#[tokio::test(start_paused = true)]
async fn an_acknowledged_cancellation_or_disconnect_releases() {
    for held in [Held::PendingConnect, Held::Established] {
        let os = Os::new(Some(true));
        assert!(release(&os, &Tokio, held, budgets()).await, "{held:?}");
        assert_eq!(os.disconnects.load(Ordering::SeqCst), 1);
    }
}

#[tokio::test(start_paused = true)]
async fn a_failed_disconnect_is_not_a_release() {
    for held in [Held::PendingConnect, Held::Established] {
        let started = tokio::time::Instant::now();
        assert!(
            !release(&Os::new(Some(false)), &Tokio, held, budgets()).await,
            "{held:?}"
        );
        assert_eq!(started.elapsed(), budgets().disconnect, "{held:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn an_unavailable_adapter_withholds_the_release_without_disconnecting() {
    for held in [Held::PendingConnect, Held::Established] {
        let mut os = Os::new(Some(true));
        os.prepare = Some(false);
        assert!(!release(&os, &Tokio, held, budgets()).await, "{held:?}");
        assert_eq!(os.disconnects.load(Ordering::SeqCst), 0);
    }
}

#[tokio::test(start_paused = true)]
async fn a_yielding_wedge_cannot_outlive_the_whole_release_budget() {
    let mut os = Os::new(Some(true));
    os.prepare = None;
    let started = tokio::time::Instant::now();
    assert!(!release(&os, &Tokio, Held::PendingConnect, budgets()).await);
    assert_eq!(started.elapsed(), budgets().whole);
}

// ---- wedged synchronous native call --------------------------------------------------------------------------

/// One isolated worker: a thread that runs `release` on its own single-threaded runtime and then
/// finishes its gate exactly like `FinishGuard` (clean only on an observed release).
fn spawn_release_worker(gate: Arc<ReleaseGate>, os: Os, held: Held) {
    spawn_isolated("test-link".into(), move || {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        let released = runtime.block_on(release(&os, &Tokio, held, budgets()));
        let _ = gate.finish_with(released);
    })
    .unwrap();
}

fn wait_until(mut condition: impl FnMut() -> bool) -> bool {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if condition() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    false
}

#[test]
fn a_wedged_synchronous_native_call_blocks_only_its_own_worker() {
    // Phone A's native call blocks its thread synchronously (a `dispatch_sync` that never
    // returns): no async timeout can preempt it.
    let (wedge_tx, wedge_rx) = std::sync::mpsc::channel::<()>();
    let gate_a = ReleaseGate::new();
    {
        let gate = Arc::clone(&gate_a);
        spawn_isolated("wedged-link".into(), move || {
            let _ = wedge_rx.recv(); // wedged inside a synchronous native call
            let _ = gate.finish_with(true);
        })
        .unwrap();
    }
    // Phone B releases normally on its own thread, concurrently.
    let gate_b = ReleaseGate::new();
    spawn_release_worker(Arc::clone(&gate_b), Os::new(Some(true)), Held::Established);
    assert!(wait_until(|| gate_b.is_finished()), "B must not wait for A");
    assert!(!gate_b.is_failed());
    assert!(gate_b.request(), "B's observed release is announced");
    // A is still wedged: nothing about it is finished, requested-release is withheld, and the
    // process-wide release is not announced (fail closed, no clean-release claim).
    assert!(!gate_a.is_finished());
    assert!(!gate_a.request());
    let announced = Arc::new(AtomicU32::new(0));
    {
        let announced = Arc::clone(&announced);
        spawn_release_coordinator(
            vec![],
            vec![Arc::clone(&gate_a), Arc::clone(&gate_b)],
            move || {
                announced.fetch_add(1, Ordering::SeqCst);
            },
        )
        .unwrap();
    }
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(announced.load(Ordering::SeqCst), 0);
    // Un-wedging A lets the coordinator observe both gates; only then is the release announced.
    wedge_tx.send(()).unwrap();
    assert!(wait_until(|| announced.load(Ordering::SeqCst) == 1));
}

#[test]
fn an_unacknowledged_pending_connect_never_announces_even_after_the_core_requests_it() {
    let gate = ReleaseGate::new();
    spawn_release_worker(Arc::clone(&gate), Os::new(None), Held::PendingConnect);
    // The worker finishes (bounded) but UNCLEAN: the core's request announces nothing.
    assert!(wait_until(|| gate.is_finished()));
    assert!(gate.is_failed());
    assert!(!gate.request());
    assert!(!gate.is_announced());
    let announced = Arc::new(AtomicU32::new(0));
    {
        let announced = Arc::clone(&announced);
        spawn_release_coordinator(vec![], vec![Arc::clone(&gate)], move || {
            announced.fetch_add(1, Ordering::SeqCst);
        })
        .unwrap();
    }
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(
        announced.load(Ordering::SeqCst),
        0,
        "no ShutdownComplete either"
    );
}

// ---- power losses --------------------------------------------------------------------------------------------

/// Counts how often it was woken.
#[derive(Default)]
struct Wakes(AtomicU32);

impl Wake for Wakes {
    fn wake(self: Arc<Self>) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

fn counting() -> (Arc<Wakes>, Waker) {
    let wakes = Arc::new(Wakes::default());
    (Arc::clone(&wakes), Waker::from(wakes))
}

fn poll_with(future: &mut EndedSince<'_>, waker: &Waker) -> Poll<()> {
    std::pin::Pin::new(future).poll(&mut Context::from_waker(waker))
}

fn woken(wakes: &Wakes) -> u32 {
    wakes.0.load(Ordering::SeqCst)
}

#[test]
fn a_loss_before_the_release_starts_counts() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    ledger.record_loss();
    let (_wakes, waker) = counting();
    assert_eq!(
        poll_with(&mut ledger.ended_since(&mark), &waker),
        Poll::Ready(())
    );
}

#[test]
fn a_loss_before_the_connect_never_counts() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.record_loss();
    ledger.mark_issued(PHONE, &mark);
    let (_wakes, waker) = counting();
    let mut lost = ledger.ended_since(&mark);
    assert_eq!(poll_with(&mut lost, &waker), Poll::Pending);
    ledger.record_loss();
    assert_eq!(poll_with(&mut lost, &waker), Poll::Ready(()));
}

#[test]
fn an_unissued_connect_has_no_loss() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.record_loss();
    let (_wakes, waker) = counting();
    assert_eq!(
        poll_with(&mut ledger.ended_since(&mark), &waker),
        Poll::Pending
    );
    assert!(!mark.is_issued());
}

#[test]
fn one_loss_wakes_every_waiter() {
    let ledger = LinkLedger::default();
    let (first, second) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &first);
    ledger.mark_issued(PHONE, &second);
    let ((wakes_a, waker_a), (wakes_b, waker_b)) = (counting(), counting());
    let (mut a, mut b) = (ledger.ended_since(&first), ledger.ended_since(&second));
    assert_eq!(poll_with(&mut a, &waker_a), Poll::Pending);
    assert_eq!(poll_with(&mut b, &waker_b), Poll::Pending);
    ledger.record_loss();
    assert_eq!((woken(&wakes_a), woken(&wakes_b)), (1, 1));
    assert_eq!(poll_with(&mut a, &waker_a), Poll::Ready(()));
    assert_eq!(poll_with(&mut b, &waker_b), Poll::Ready(()));
}

#[test]
fn polling_again_keeps_one_waiter() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    let ((wakes_a, waker_a), (wakes_b, waker_b)) = (counting(), counting());
    let mut lost = ledger.ended_since(&mark);
    assert_eq!(poll_with(&mut lost, &waker_a), Poll::Pending);
    assert_eq!(poll_with(&mut lost, &waker_b), Poll::Pending);
    assert_eq!(ledger.waiting(), 1);
    ledger.record_loss();
    assert_eq!((woken(&wakes_a), woken(&wakes_b)), (0, 1));
}

#[test]
fn a_dropped_waiter_leaves_nothing_behind() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    let (wakes, waker) = counting();
    let (mut a, mut b) = (ledger.ended_since(&mark), ledger.ended_since(&mark));
    assert_eq!(poll_with(&mut a, &waker), Poll::Pending);
    assert_eq!(poll_with(&mut b, &waker), Poll::Pending);
    drop(a);
    assert_eq!(ledger.waiting(), 1);
    drop(b);
    assert_eq!(ledger.waiting(), 0);
    ledger.record_loss();
    assert_eq!(woken(&wakes), 0);
}

#[test]
fn a_mark_keeps_its_first_count() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    ledger.record_loss();
    ledger.mark_issued(PHONE, &mark);
    let (_wakes, waker) = counting();
    assert_eq!(
        poll_with(&mut ledger.ended_since(&mark), &waker),
        Poll::Ready(())
    );
}

// ---- link ends -----------------------------------------------------------------------------------------------

#[test]
fn an_end_after_the_connect_counts() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    ledger.record_end(PHONE);
    let (_wakes, waker) = counting();
    assert_eq!(
        poll_with(&mut ledger.ended_since(&mark), &waker),
        Poll::Ready(())
    );
}

#[test]
fn an_end_before_the_connect_never_counts() {
    let ledger = LinkLedger::default();
    let (first, second) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &first);
    ledger.record_end(PHONE);
    ledger.mark_issued(PHONE, &second);
    let (_wakes, waker) = counting();
    let mut ended = ledger.ended_since(&second);
    assert_eq!(poll_with(&mut ended, &waker), Poll::Pending);
    ledger.record_end(PHONE);
    assert_eq!(poll_with(&mut ended, &waker), Poll::Ready(()));
}

#[test]
fn an_end_of_another_phone_never_counts() {
    let ledger = LinkLedger::default();
    let (a, b) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &a);
    ledger.mark_issued(OTHER_PHONE, &b);
    let (_wakes, waker) = counting();
    let mut ended = ledger.ended_since(&a);
    assert_eq!(poll_with(&mut ended, &waker), Poll::Pending);
    ledger.record_end(OTHER_PHONE);
    assert_eq!(poll_with(&mut ended, &waker), Poll::Pending);
    assert_eq!(ledger.waiting(), 1);
    ledger.record_end(PHONE);
    assert_eq!(poll_with(&mut ended, &waker), Poll::Ready(()));
}

#[test]
fn an_end_of_an_unknown_link_is_ignored() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.record_end(PHONE);
    ledger.mark_issued(PHONE, &mark);
    let (_wakes, waker) = counting();
    assert_eq!(
        poll_with(&mut ledger.ended_since(&mark), &waker),
        Poll::Pending
    );
}

#[test]
fn an_end_wakes_its_waiter() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    let (wakes, waker) = counting();
    let mut ended = ledger.ended_since(&mark);
    assert_eq!(poll_with(&mut ended, &waker), Poll::Pending);
    ledger.record_end(PHONE);
    assert_eq!(woken(&wakes), 1);
    assert_eq!(poll_with(&mut ended, &waker), Poll::Ready(()));
}

// ---- a central that powers off --------------------------------------------------------------------------------

const BOTH: [Held; 2] = [Held::PendingConnect, Held::Established];
const LOSS_AFTER: Duration = Duration::from_millis(100);

async fn lose_after(ledger: &LinkLedger) {
    tokio::time::sleep(LOSS_AFTER).await;
    ledger.record_loss();
}

/// Releases `held` while the central powers off `LOSS_AFTER` into the release.
async fn release_with_a_loss(os: &Os, held: Held) -> (bool, Duration) {
    let started = tokio::time::Instant::now();
    let (released, ()) = tokio::join!(release(os, &Tokio, held, budgets()), lose_after(&os.ledger));
    (released, started.elapsed())
}

#[tokio::test(start_paused = true)]
async fn a_central_that_powered_off_releases_the_link() {
    for held in BOTH {
        let os = Os::new(None);
        os.ledger.record_loss();
        let started = tokio::time::Instant::now();
        assert!(release(&os, &Tokio, held, budgets()).await, "{held:?}");
        assert_eq!(os.disconnects.load(Ordering::SeqCst), 0);
        assert_eq!(started.elapsed(), Duration::ZERO);
    }
}

#[tokio::test(start_paused = true)]
async fn a_refused_disconnect_waits_for_the_power_loss() {
    for held in BOTH {
        let outcome = release_with_a_loss(&Os::new(Some(false)), held).await;
        assert_eq!(outcome, (true, LOSS_AFTER), "{held:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn an_unanswered_disconnect_is_overtaken_by_the_power_loss() {
    for held in BOTH {
        let outcome = release_with_a_loss(&Os::new(None), held).await;
        assert_eq!(outcome, (true, LOSS_AFTER), "{held:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn a_power_loss_before_the_connect_does_not_release() {
    for held in BOTH {
        let ledger = Arc::new(LinkLedger::default());
        ledger.record_loss();
        let os = Os::on(ledger, None);
        let started = tokio::time::Instant::now();
        assert!(!release(&os, &Tokio, held, budgets()).await, "{held:?}");
        assert_eq!(started.elapsed(), budgets().disconnect);
    }
}

// ---- a phone that ends the link -------------------------------------------------------------------------------

async fn end_after(ledger: &LinkLedger) {
    tokio::time::sleep(LOSS_AFTER).await;
    ledger.record_end(PHONE);
}

#[tokio::test(start_paused = true)]
async fn a_link_the_phone_ended_is_released_without_a_disconnect() {
    for held in BOTH {
        let os = Os::new(None);
        os.ledger.record_end(PHONE);
        let started = tokio::time::Instant::now();
        assert!(release(&os, &Tokio, held, budgets()).await, "{held:?}");
        assert_eq!(os.disconnects.load(Ordering::SeqCst), 0);
        assert_eq!(started.elapsed(), Duration::ZERO);
    }
}

#[tokio::test(start_paused = true)]
async fn an_end_during_the_release_releases() {
    for held in BOTH {
        for ack in [None, Some(false)] {
            let os = Os::new(ack);
            let started = tokio::time::Instant::now();
            let (released, ()) =
                tokio::join!(release(&os, &Tokio, held, budgets()), end_after(&os.ledger));
            assert_eq!(
                (released, started.elapsed()),
                (true, LOSS_AFTER),
                "{held:?} {ack:?}"
            );
        }
    }
}

#[tokio::test(start_paused = true)]
async fn an_end_of_an_earlier_link_does_not_release() {
    for held in BOTH {
        let ledger = Arc::new(LinkLedger::default());
        let _first = Os::on(Arc::clone(&ledger), None);
        ledger.record_end(PHONE);
        let second = Os::on(ledger, None);
        let started = tokio::time::Instant::now();
        let released = release(&second, &Tokio, held, budgets()).await;
        assert!(!released, "{held:?}");
        assert_eq!(started.elapsed(), budgets().disconnect);
        let gate = ReleaseGate::new();
        let _ = gate.finish_with(released);
        assert!(!gate.request(), "a second connect stays fenced");
    }
}

#[tokio::test(start_paused = true)]
async fn another_phones_end_does_not_release() {
    for held in BOTH {
        let ledger = Arc::new(LinkLedger::default());
        let first = Os::on(Arc::clone(&ledger), None);
        let _second = Os::linked(Arc::clone(&ledger), OTHER_PHONE, None);
        ledger.record_end(OTHER_PHONE);
        let started = tokio::time::Instant::now();
        let released = release(&first, &Tokio, held, budgets()).await;
        assert!(!released, "{held:?}");
        assert_eq!(started.elapsed(), budgets().disconnect);
        let gate = ReleaseGate::new();
        let _ = gate.finish_with(released);
        assert!(!gate.request(), "a second connect stays fenced");
    }
}

/// `(acquired, os_ended, connected, issued) -> held`, every input (design D4).
#[test]
fn held_kind_follows_the_table() {
    use Held::{Established, Nothing, PendingConnect};
    let table = [
        (false, false, false, false, Nothing),
        (false, false, false, true, Nothing),
        (false, false, true, false, Nothing),
        (false, false, true, true, Nothing),
        (false, true, false, false, Nothing),
        (false, true, false, true, Nothing),
        (false, true, true, false, Nothing),
        (false, true, true, true, Nothing),
        (true, true, false, false, Nothing),
        (true, true, false, true, Nothing),
        (true, true, true, false, Nothing),
        (true, true, true, true, Nothing),
        (true, false, true, false, Established),
        (true, false, true, true, Established),
        (true, false, false, true, PendingConnect),
        (true, false, false, false, Nothing),
    ];
    for (acquired, os_ended, connected, issued, expected) in table {
        assert_eq!(
            held_kind(acquired, os_ended, connected, issued),
            expected,
            "acquired {acquired}, os_ended {os_ended}, connected {connected}, issued {issued}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn two_links_of_one_central_are_both_announced() {
    let ledger = Arc::new(LinkLedger::default());
    let first = Os::on(Arc::clone(&ledger), None);
    let second = Os::on(Arc::clone(&ledger), None);
    let (a, b, ()) = tokio::join!(
        release(&first, &Tokio, Held::Established, budgets()),
        release(&second, &Tokio, Held::Established, budgets()),
        lose_after(&ledger)
    );
    for released in [a, b] {
        assert!(released);
        let gate = ReleaseGate::new();
        let _ = gate.finish_with(released);
        assert!(gate.request());
    }
}

// ---- connect results ----------------------------------------------------------------------------------------

fn poll_connect(future: &mut ConnectedSince<'_>) -> Poll<ConnectResult> {
    let (_wakes, waker) = counting();
    std::pin::Pin::new(future).poll(&mut Context::from_waker(&waker))
}

fn result_of(ledger: &LinkLedger, mark: &ConnectMark) -> Poll<ConnectResult> {
    poll_connect(&mut ledger.connected_since(mark))
}

#[test]
fn a_connect_after_the_issue_is_the_result() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    let (wakes, waker) = counting();
    let mut wait = ledger.connected_since(&mark);
    let mut context = Context::from_waker(&waker);
    assert_eq!(
        std::pin::Pin::new(&mut wait).poll(&mut context),
        Poll::Pending
    );
    ledger.record_connect(PHONE);
    assert_eq!(woken(&wakes), 1);
    assert_eq!(
        poll_connect(&mut wait),
        Poll::Ready(ConnectResult::Connected)
    );
}

#[test]
fn a_connect_before_the_issue_never_counts() {
    let ledger = LinkLedger::default();
    let (first, second) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &first);
    ledger.record_connect(PHONE);
    ledger.mark_issued(PHONE, &second);
    assert_eq!(result_of(&ledger, &second), Poll::Pending);
}

#[test]
fn an_end_wins_over_an_earlier_connect() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    ledger.record_connect(PHONE);
    ledger.record_end(PHONE);
    assert_eq!(
        result_of(&ledger, &mark),
        Poll::Ready(ConnectResult::Ended(OsError::ConnectionFailed))
    );
}

#[test]
fn a_loss_wins_over_an_end_and_a_connect() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    ledger.record_connect(PHONE);
    ledger.record_end(PHONE);
    ledger.record_loss();
    assert_eq!(
        result_of(&ledger, &mark),
        Poll::Ready(ConnectResult::RadioOff)
    );
}

#[test]
fn a_thousand_other_links_change_nothing() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    let mut wait = ledger.connected_since(&mark);
    assert_eq!(poll_connect(&mut wait), Poll::Pending);
    for n in 0..1000 {
        let (link, other) = (format!("other-{n}"), ConnectMark::default());
        ledger.mark_issued(&link, &other);
        ledger.record_connect(&link);
        ledger.record_end(&link);
    }
    assert_eq!(poll_connect(&mut wait), Poll::Pending);
    ledger.record_connect(PHONE);
    assert_eq!(
        poll_connect(&mut wait),
        Poll::Ready(ConnectResult::Connected)
    );
}

#[test]
fn a_dropped_connect_wait_leaves_no_waiter() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &mark);
    let mut wait = ledger.connected_since(&mark);
    assert_eq!(poll_connect(&mut wait), Poll::Pending);
    assert_eq!(ledger.waiting(), 1);
    drop(wait);
    assert_eq!(ledger.waiting(), 0);
}

#[test]
fn an_unissued_mark_stays_pending() {
    let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
    ledger.record_connect(PHONE);
    ledger.record_end(PHONE);
    ledger.record_loss();
    assert_eq!(result_of(&ledger, &mark), Poll::Pending);
}

#[test]
fn a_failed_connect_keeps_its_error_kind() {
    for (error, code, retryable) in [
        (OsError::Timeout, "setup_timeout", true),
        (OsError::NotSupported, "le_unsupported", false),
        (OsError::ConnectionFailed, "gatt_connect", true),
        (OsError::Other, "gatt_connect", true),
    ] {
        let (ledger, mark) = (LinkLedger::default(), ConnectMark::default());
        ledger.mark_issued(PHONE, &mark);
        ledger.record_connect_failure(PHONE, error);
        let Poll::Ready(result) = result_of(&ledger, &mark) else {
            panic!("no result for {error:?}");
        };
        assert_eq!(result.outcome(), Err(Failure::new(code, retryable)));
    }
}

#[test]
fn a_successful_and_a_radio_off_result_have_their_outcomes() {
    assert_eq!(ConnectResult::Connected.outcome(), Ok(()));
    assert_eq!(
        ConnectResult::RadioOff.outcome(),
        Err(Failure::new("radio_off", true))
    );
}

#[test]
fn a_failure_of_an_earlier_connect_is_not_carried_over() {
    let ledger = LinkLedger::default();
    let (first, second) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &first);
    ledger.record_connect_failure(PHONE, OsError::NotSupported);
    ledger.mark_issued(PHONE, &second);
    ledger.record_end(PHONE);
    assert_eq!(
        result_of(&ledger, &second),
        Poll::Ready(ConnectResult::Ended(OsError::ConnectionFailed))
    );
}

// ---- forgotten links ----------------------------------------------------------------------------------------

#[test]
fn released_links_leave_no_record() {
    let ledger = LinkLedger::default();
    for n in 0..1500 {
        let (link, mark) = (format!("phone-{n}"), ConnectMark::default());
        ledger.mark_issued(&link, &mark);
        ledger.record_end(&link);
        ledger.forget(&link, &mark);
    }
    assert_eq!(ledger.links(), 0);
}

#[test]
fn a_newer_connect_keeps_the_record() {
    let ledger = LinkLedger::default();
    let (a, b) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &a);
    ledger.mark_issued(PHONE, &b);
    ledger.forget(PHONE, &a);
    assert_eq!(ledger.links(), 1);
    ledger.record_end(PHONE);
    assert_eq!(
        result_of(&ledger, &b),
        Poll::Ready(ConnectResult::Ended(OsError::ConnectionFailed))
    );
}

#[test]
fn an_end_of_a_forgotten_link_is_ignored() {
    let ledger = LinkLedger::default();
    let mark = ConnectMark::default();
    ledger.mark_issued(PHONE, &mark);
    ledger.forget(PHONE, &mark);
    ledger.record_end(PHONE);
    assert_eq!(ledger.links(), 0);
}

#[test]
fn a_link_forgotten_and_connected_again_is_not_released_by_the_old_mark() {
    let ledger = LinkLedger::default();
    let (a, b) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &a);
    ledger.forget(PHONE, &a);
    ledger.mark_issued(PHONE, &b);
    ledger.forget(PHONE, &a);
    assert_eq!(ledger.links(), 1);
}

#[test]
fn an_unset_mark_forgets_nothing() {
    let ledger = LinkLedger::default();
    let (set, unset) = (ConnectMark::default(), ConnectMark::default());
    ledger.mark_issued(PHONE, &set);
    ledger.forget(PHONE, &unset);
    assert_eq!(ledger.links(), 1);
}

/// Issues a connect to `PHONE` as `macos.rs` does: the queue block marks it.
fn issued(ledger: &LinkLedger, hold: &mut LinkHold<&'static str>) -> Attempt<()> {
    let mark = hold.mark();
    hold.issue(&PHONE, false, || {
        ledger.mark_issued(PHONE, &mark);
        Ok::<_, ()>(Some(()))
    })
    .expect("not cancelled")
    .expect("issued")
}

fn kept(hold: &mut LinkHold<&'static str>) -> Option<(&'static str, Held)> {
    hold.take().map(|(device, held, _)| (device, held))
}

#[test]
fn a_completed_connect_keeps_the_phone_for_the_release() {
    for (result, held) in [
        (ConnectResult::Connected, Held::Established),
        (ConnectResult::Ended(OsError::Timeout), Held::Nothing),
        (ConnectResult::RadioOff, Held::PendingConnect),
    ] {
        let ledger = LinkLedger::default();
        let mut hold = LinkHold::default();
        let attempt = issued(&ledger, &mut hold);
        hold.completed(attempt, result);
        assert_eq!(kept(&mut hold), Some((PHONE, held)), "{result:?}");
        assert_eq!(kept(&mut hold), None, "handed out once");
    }
}

#[test]
fn an_unanswered_connect_keeps_the_phone_as_pending() {
    let ledger = LinkLedger::default();
    let mut hold = LinkHold::default();
    drop(issued(&ledger, &mut hold));
    assert_eq!(kept(&mut hold), Some((PHONE, Held::PendingConnect)));
}

#[test]
fn an_end_reported_by_the_link_loop_leaves_nothing_to_release() {
    let ledger = LinkLedger::default();
    let mut hold = LinkHold::default();
    let attempt = issued(&ledger, &mut hold);
    hold.completed(attempt, ConnectResult::Connected);
    hold.saw_os_end(false);
    hold.saw_os_end(true);
    hold.saw_os_end(false);
    assert_eq!(kept(&mut hold), Some((PHONE, Held::Nothing)));
}

#[test]
fn a_cancelled_operation_issues_no_connect() {
    let mut hold = LinkHold::default();
    let issued = hold.issue(&PHONE, true, || -> Result<Option<()>, ()> {
        panic!("the connect was issued")
    });
    assert!(issued.is_none());
    assert_eq!(kept(&mut hold), None);
}

/// The issuing block runs on the queue some time after it was submitted; a shutdown can come in
/// between.
#[test]
fn a_cancellation_while_the_connect_is_queued_issues_nothing() {
    let ledger = LinkLedger::default();
    let cancelled = AtomicBool::new(false);
    let mut hold = LinkHold::default();
    let mark = hold.mark();
    let issued = hold.issue(&PHONE, cancelled.load(Ordering::SeqCst), || {
        cancelled.store(true, Ordering::SeqCst);
        let wanted = ledger.mark_issued_unless("phone", &mark, || cancelled.load(Ordering::SeqCst));
        Ok::<_, ()>(wanted.then_some(()))
    });
    assert!(issued.is_none());
    assert!(!mark.is_issued());
    assert_eq!(ledger.links(), 0);
    // The release has nothing to wait for.
    assert_eq!(kept(&mut hold), Some((PHONE, Held::Nothing)));
}

#[test]
fn a_connect_that_was_never_issued_leaves_nothing_to_release() {
    let mut hold = LinkHold::default();
    assert_eq!(kept(&mut hold), None);
    assert!(matches!(
        hold.issue(&PHONE, false, || Err::<Option<()>, _>(())),
        Some(Err(()))
    ));
    assert_eq!(kept(&mut hold), Some((PHONE, Held::Nothing)));
}
