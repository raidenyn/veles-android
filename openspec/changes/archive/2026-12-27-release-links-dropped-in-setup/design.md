## Context

`brainstorm.md` holds the cause and the measurements. The parts that matter here:

- One worker thread serves one link in `native-bridge/host/src/macos.rs`. When it ends, `release_device` calls the portable `release` in `macos_link.rs`. Only when that returns `true` is `LinkReleased` announced and the phone's address freed.
- `PowerLedger` counts state callbacks below powered-on. A `ConnectMark`, set in the queue block that issues the connect, keeps the count of that moment. `release` accepts a power loss after the mark.
- `did_disconnect_peripheral_error` in the vendored `bluest` first broadcasts to the peripheral's receivers, then to the central's. The first broadcast fails the setup step. `disconnect_device` subscribes to the second one only when the release starts, which is too late.
- All CoreBluetooth calls and callbacks run on one serial queue.

## Goals / Non-Goals

**Goals:**
- A link or connect that the system reports as ended is released, whether the report comes before or during the release.
- Neither the report of another phone nor that of an earlier link releases a live link.
- The rule is tested on every host, without CoreBluetooth.

**Non-Goals:**
- No change of the core, the ingress, the wire contract, the extension, Android or the Windows adapter.
- No new failure stage: the failed `connect` keeps `gatt_profile` or `subscribe`.
- No removal of the paths that set `os_ended` today. They stay correct.

## Decisions

### D1. The ledger also records ended links (`macos_link.rs`)

`PowerLedger` becomes `LinkLedger`, `LostSince` becomes `EndedSince`:

```rust
#[derive(Debug, Default)] pub struct LinkLedger { /* Mutex<LedgerState> */ }
struct LedgerState { losses: u64, ends: HashMap<String, u64>, next_waiter: u64, waiting: Vec<(u64, Waker)> }
#[derive(Debug, Default)] pub struct ConnectMark(OnceLock<Issued>);
struct Issued { link: String, losses: u64, ends: u64 }

impl LinkLedger {
    pub fn record_loss(&self);                                   // as before
    pub fn record_end(&self, link: &str);                        // ends[link] += 1 when `link` is known, then wake all
    pub fn mark_issued(&self, link: &str, mark: &ConnectMark);   // makes `link` known, stores both counts once
    pub fn ended_since<'a>(&'a self, mark: &'a ConnectMark) -> EndedSince<'a>;
    pub fn waiting(&self) -> usize;
}
```

`ended_since` is ready when the mark is set and `losses` or `ends[link]` is greater than the stored count. The check and the
registration of the waker stay under one lock.

- `record_end` ignores a link that was never marked, so the map holds one entry for each phone this process has connected.
- Every record wakes all waiters. A waiter whose link did not end registers again at its next poll.
- `link` is the text of the peripheral's identifier. Both sides make it with `DeviceId::to_string()`.

*Alternative:* one counter with one mark per link and a list of live marks. It needs a second clean-up path; rejected.

### D2. The observer of the vendored `bluest`

`Adapter::with_state_observer(observer)` becomes:

```rust
pub async fn with_observers(
    on_state: impl Fn(bool) + Send + Sync + 'static,
    on_end: impl Fn(DeviceId) + Send + Sync + 'static,
) -> Option<Self>;
```

- `on_end` runs in `didDisconnectPeripheral` and in `didFailToConnectPeripheral`, as the first statement, so before any broadcast. A worker that the broadcast wakes finds the record.
- The identifier is read from the `CBPeripheral` directly. `Device::id()` must not be used there: it dispatches onto the queue it would run on, and waits for itself.
- Both observers keep the rule of today: they run on the CoreBluetooth queue and must not call `bluest`.

**Why the order is right.** The connect, its mark and the reports all run on the serial queue, so a report is wholly before or
wholly after a connect. A new connect to the same phone is issued only after the old link was released. macOS gives one
report for each link, also after two cancels (measured), and at a power-off it reports before the state callback (measured).
So no report of an old link is left to arrive after the new mark.

### D3. `release` (`macos_link.rs`)

`OsLink::power_lost` becomes `ended`, answered by `ended_since`. The rest of `release` does not change:

| Event | Result |
|---|---|
| `ended` is ready, by a report or a power loss | `true`; asked first, so with a record already there no disconnect is issued |
| `disconnect` returns `true` | `true` |
| `disconnect` returns `false` | go on waiting for `ended` until the limit, then `false` |
| neither within the limit | `false` |

A report with an error, which `disconnect_device` returns as an error, is now the first row.

### D4. The adapter (`macos.rs`)

`power()` becomes `ledger()`. `shared_adapter` passes both observers. The issue hook in `set_up_link` calls
`mark_issued(&id.to_string(), &mark)`. `Held`, `held_kind`, `bounded` and `run_link` do not change.

### D5. Provenance of the vendored crate

The same five files stay patched. `src/adapter.rs`, `src/corebluetooth/adapter.rs` and `src/corebluetooth/delegates.rs` get new
patched hashes in `VELES-PATCH.md` and `VELES-MANIFEST.sha256`, and new parts in `VELES-PATCH.diff`. The pristine hashes stay.

### D6. Proof on devices

The setup of `docs/evidence/otp-259-drop-in-setup/`: the real host in the test bundle, its driver, and the test peripheral.
Then one run with Chrome, the unmodified extension and the Veles app, because the host is a part of that path.

## Risks / Trade-offs

- [A second report for one link would release the next link of the same phone] → measured: one report for each link; the device runs look for a second open link.
- [`didFailToConnect` during a cancelled connect was not measured] → it is a completion by the specification, and it is bound to the phone and the mark like the other report.
- [An observer that calls `bluest` blocks the queue] → the ledger calls nothing; the rule is written at both observers.
- [The host fails the setup because services changed, and the phone ends the link right after] → covered: the report is recorded, whichever comes first.

## Migration Plan

One release of the native host. No stored data and no message changes. Going back is the previous host.

## Open Questions

None.
