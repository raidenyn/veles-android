## Context

See `brainstorm.md` for the cause, the measurements and the owner's decision. The parts that matter here:

- One worker thread serves one link in `native-bridge/host/src/macos.rs`. When the link ends, `link_main` calls `release_device`, which calls the portable `release` in `macos_link.rs`. Only when that returns `true` does `FinishGuard` announce `LinkReleased`, and only then does the core free the target.
- All CoreBluetooth calls and callbacks run on one serial queue inside the vendored `bluest`. `Dispatched::dispatch` runs a block on that queue and waits for it.
- `bluest` tells its users about a state change through a broadcast of 16 entries that drops old ones, and the receiver then asks for the state again. Neither fits an authoritative completion.

## Goals / Non-Goals

**Goals:**
- A power-off releases every link and pending connect that was issued before it, whether the callback comes before or after the release starts.
- A live link is never released by a callback that is older than its connect.
- The rule is tested on every host, without CoreBluetooth.

**Non-Goals:**
- No change of the core, the ingress, the wire contract, the extension or the Windows adapter.
- No repair of a link whose release already failed for another reason. It stays fenced, as today.
- No change of how a scan is released.

## Decisions

### D1. A ledger of state callbacks, in the host (`macos_link.rs`)

```rust
#[derive(Debug, Default)]
pub struct PowerLedger { /* Mutex over { losses: u64, next_waiter: u64, waiting: Vec<(u64, Waker)> } */ }
#[derive(Debug, Default)]
pub struct ConnectMark(/* OnceLock<u64> */);

impl PowerLedger {
    pub fn record_loss(&self);                       // losses += 1, then wake every waiter outside the lock
    pub fn mark_issued(&self, mark: &ConnectMark);   // stores the present count once; a second call changes nothing
    pub fn lost_since<'a>(&'a self, mark: &'a ConnectMark) -> LostSince<'a>;
    pub fn waiting(&self) -> usize;                  // number of registered waiters
}
/// `Future<Output = ()>`; its `Drop` removes its own entry from `waiting`.
pub struct LostSince<'a> { /* ledger, mark, id: Option<u64> */ }
impl ConnectMark { pub fn is_issued(&self) -> bool; }
```

`lost_since` is ready when `mark` is set and `losses` is greater than the stored count. It looks at the count under the
lock and registers its waker under the same lock, so no callback is missed between the two. It never becomes ready for a
mark that is not set. Each future has at most one entry: a new poll
replaces its waker, and dropping the future removes it. Without that, each ordinary release would leave the waker of its
finished runtime in the list until the next power-off.

It uses the standard library only: `tokio` is no dependency of the crate outside macOS, and the logic has to run in the
tests on Linux and Windows.

The ledger is one per process, like the central manager. One `ConnectMark` belongs to one link worker, which issues at
most one connect.

*Alternative:* put the count into `bluest`. Then the tests on Linux could not reach it, because that code needs CoreBluetooth.

### D2. Two hooks in the vendored `bluest`

```rust
// src/adapter.rs, for macOS and iOS
pub async fn with_state_observer(observer: impl Fn(bool) + Send + Sync + 'static) -> Option<Self>;
pub async fn connect_device_with(&self, device: &Device, on_issue: impl FnOnce() + Send) -> Result<()>;
```

- `observer(powered_on)` runs inside `centralManagerDidUpdateState`, before the existing broadcast. `powered_on` is `central.state() == PoweredOn`, read in that callback: it is the state that the callback reports.
- `on_issue` runs inside the queue block that calls `connectPeripheral`, directly before that call. The same block first reads `central.state()`. When it is not `PoweredOn`, the block does neither, and `connect_device_with` returns `AdapterUnavailable`. The check that exists before the block stays.
- `default()` and `connect_device(device)` keep their behaviour and call the new functions with nothing to observe.
- Both hooks run on the CoreBluetooth queue. They must not call `bluest`, because `dispatch` from that queue would wait for itself. The two ledger calls take a short lock and wake tasks, nothing else.

**Why the order is right.** The connect and the callback both run on the serial queue, so each connect is wholly before or
wholly after each callback. A callback after the connect raises the count above the mark; a callback before it is already
in the mark. A connect issued after the radio went off but before the callback was delivered is ended by that same callback.
Without the check in the block, a callback between the first check and the block would leave a connect that went to a
central that is off, with a mark that already holds the loss: nothing would ever complete it. With the check it is never
issued, so its worker holds nothing. The check only refuses to start a connect; it certifies no release.

### D3. `release` accepts the power loss

`OsLink` gets `fn power_lost(&self) -> impl Future<Output = ()> + Send`, which the macOS adapter answers with `lost_since`.

Inside the present limits (`whole`, and `disconnect` inside it, after `prepare`), `release` waits for the first of two:

| Event | Result |
|---|---|
| `power_lost` is ready | `true`; it is asked first, so with a loss already recorded no disconnect is issued |
| `disconnect` returns `true` | `true` |
| `disconnect` returns `false` | go on waiting for `power_lost` until the `disconnect` limit, then `false` |
| neither within the limit | `false` |

`prepare` returning `false` stays an immediate `false`. The third row is needed because `bluest` refuses a disconnect at
once while the central is off, which can be before the callback was handled.

### D4. What the worker holds (`macos.rs`)

`Held` gets `mark: Arc<ConnectMark>`. `kind()` becomes:

| device | os_ended | connected | mark issued | result |
|---|---|---|---|---|
| none | any | any | any | `Nothing` |
| some | yes | any | any | `Nothing` |
| some | no | yes | any | `Established` |
| some | no | no | yes | `PendingConnect` |
| some | no | no | no | `Nothing` |

The table moves into a portable function `held_kind(acquired, os_ended, connected, issued) -> Held` in `macos_link.rs`, so
that it can be tested. `shared_adapter` creates the central with an observer that calls `record_loss` when `powered_on` is
`false`.

### D5. Provenance of the vendored crate

Three more files change: `src/adapter.rs`, `src/corebluetooth/adapter.rs`, `src/corebluetooth/delegates.rs`. Each gets
its row (pristine and patched hash) in `VELES-PATCH.md`, its part of `VELES-PATCH.diff` and its new hash in
`VELES-MANIFEST.sha256`; `patchedFiles` in `verify/check-vendored-patches.mjs`
and the set in `native-bridge/host/scripts/test_build_contract.py` list five files.

### D6. Proof on the Mac

The production host in the test bundle, the unmodified extension, two phones, and the device matrix tool. Each of the two
cases runs twice: two links, and a pairing search with both phones linked before. The phones are linked before in both, as
in the Windows run that passed. In the old macOS search run they were not, and their saved addresses did not answer even
with the radio on, so that run could not show a return.

## Risks / Trade-offs

- [States other than `poweredOff` were not measured, and the header does not name pending connects] → the owner accepted this; the documentation says which part was measured.
- [A later macOS could keep a link over a power-off] → the header states the opposite as contract; the Mac runs show the present behaviour, and the connect after the release would show a double link as an error in the log.
- [The hook deadlocks when it calls `bluest`] → the ledger calls nothing; the rule is written at both hooks.
- [Callbacks that macOS joins into one] → a loss is then missed and the phone stays fenced, as today; no live link is released.

## Migration Plan

One release of the native host. No stored data and no message changes. Going back is the previous host.

## Open Questions

None.
