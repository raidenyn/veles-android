Planning: detailed

# Release links on radio off: Implementation Plan

> **For agentic workers:** this plan runs through `openspec-apply-change` and the schema's apply block, executor `superpowers:executing-plans`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** On macOS every paired phone comes back by itself after Bluetooth is turned off and on.

**Architecture:** The vendored `bluest` reports each state callback and the moment a connect is issued. A portable ledger in `macos_link.rs` orders the two, and `release` accepts "a state below powered-on was reported after this link's connect". The core and the messages do not change.

**Tech Stack:** Rust 1.98.0 (edition 2024 in the host, 2021 in `bluest`), objc2-core-bluetooth, tokio (macOS and tests only), Node 22 for the provenance check.

**Spec:** [spec.md](specs/native-link-release/spec.md), [design.md](design.md), [brainstorm.md](brainstorm.md)

## Global Constraints

- A release counts only through a native completion. No state poll, no timer and no error of an own request may become one.
- No new dependency. `macos_link.rs` uses the standard library only.
- New functions score at most 15 on cognitive complexity: `python3 -I verify/complexity/cli.py show <files>`. `scan_main` is at 15 and `run_link` at 13; do not add branches there.
- Tests do not sleep and do not read the wall clock: `#[tokio::test(start_paused = true)]` or manual polling.
- Cargo's target folder is `build/native-bridge/host-target`: `export CARGO_TARGET_DIR=$PWD/build/native-bridge/host-target` at the repository root before each cargo command.
- macOS runs follow `.agents/rules/native-bridge-test-app-tcc.md`: the bundle of `macos-test-bundle.sh`, the grant that exists, no reset, no other identity.
- Commit subjects are Conventional Commits; read `.agents/hooked-rules/repo-commit-types.md` before the first commit.

## Review Focus

1. The radio goes off and on again before the worker starts its release: the link must still be released. Test in Task 1, `a_loss_before_the_release_starts_counts`.
2. A second radio cycle in one process: a loss of the first cycle must not release a link of the second. Test in Task 1, `a_loss_before_the_connect_never_counts`.
3. The disconnect is refused before the callback was handled: the release must wait for it. Test in Task 2, `a_refused_disconnect_waits_for_the_power_loss`.
4. Two phones wait at the same time: one callback must release both. Test in Task 1, `one_loss_wakes_every_waiter`.
5. The browser asks for a connect while the radio is off or going off: the phone must not stay reserved. Test in Task 2, `held_kind_follows_the_table`; the refusal in the queue block (Task 3 Step 4) has no test without macOS and is read in the review.

Order: Task 2 needs the types of Task 1, Task 4 needs Tasks 2 and 3, Task 5 needs the host of Task 4. After Tasks 1 to 3 the host behaves as before, because nothing on macOS calls `record_loss` yet; Task 2 gives the macOS adapter a `power_lost` that never becomes ready, so that every commit compiles.

---

## Task 1: The ledger (tasks.md 1.1)

**Files:** Modify `native-bridge/host/src/macos_link.rs`; test `native-bridge/host/tests/macos_link.rs`.

**Produces:**

```rust
#[derive(Debug, Default)] pub struct PowerLedger;
#[derive(Debug, Default)] pub struct ConnectMark;
impl PowerLedger {
    pub fn record_loss(&self);
    pub fn mark_issued(&self, mark: &ConnectMark);
    pub fn lost_since<'a>(&'a self, mark: &'a ConnectMark) -> LostSince<'a>; // Future<Output = ()> + Send
    pub fn waiting(&self) -> usize;
}
impl ConnectMark { pub fn is_issued(&self) -> bool; }
```

- [ ] **Step 1: Failing tests.** Poll by hand with a waker that counts (`std::task::Wake` on an `Arc` of an `AtomicU32`).

| Test | Steps and assertions |
|---|---|
| `a_loss_before_the_release_starts_counts` | mark, `record_loss`, then the first poll of `lost_since` is `Ready` |
| `a_loss_before_the_connect_never_counts` | `record_loss`, mark, poll is `Pending`; `record_loss` again, poll is `Ready` |
| `an_unissued_connect_has_no_loss` | no mark, `record_loss`, poll is `Pending`; `is_issued()` is `false` |
| `one_loss_wakes_every_waiter` | two marks, both polls `Pending`; one `record_loss`; both wakers were woken once and both polls are `Ready` |
| `polling_again_keeps_one_waiter` | poll the same future with waker A, then with waker B: `waiting()` is 1; `record_loss`; only B was woken, once |
| `a_dropped_waiter_leaves_nothing_behind` | poll two futures, drop one: `waiting()` is 1; drop the other: 0; a `record_loss` then wakes nobody |
| `a_mark_keeps_its_first_count` | mark, `record_loss`, mark again, poll is `Ready` |

- [ ] **Step 2:** `cargo test --locked --manifest-path native-bridge/host/Cargo.toml --test macos_link` fails to compile: `PowerLedger` is missing.
- [ ] **Step 3: Implement** by design D1. State as in the design; a poisoned lock is taken over with `into_inner`, as `lock` in `macos.rs` does. `LostSince` implements `Future` and `Drop` by hand; `poll` compares and registers, or replaces its own waker, under one lock. `record_loss` takes the wakers out and wakes them after it released the lock. Document at `record_loss` that only the state callback may call it, and at `mark_issued` that only the queue block of the connect may.
- [ ] **Step 4:** The same command passes.
- [ ] **Step 5: Commit** `refactor(native-host): add a ledger of Bluetooth power losses`.

## Task 2: The release rule (tasks.md 1.2)

**Files:** Modify `native-bridge/host/src/macos_link.rs`, `native-bridge/host/src/macos.rs` (only `NativeLink`); test `native-bridge/host/tests/macos_link.rs`.

**Consumes:** Task 1. **Produces:**

```rust
pub trait OsLink { /* prepare, disconnect */ fn power_lost(&self) -> impl Future<Output = ()> + Send; }
pub fn held_kind(acquired: bool, os_ended: bool, connected: bool, issued: bool) -> Held;
```

- [ ] **Step 1: The fake.** `Os` in the test file gets `ledger: Arc<PowerLedger>` and `mark: Arc<ConnectMark>`; a constructor `Os::on(ledger: Arc<PowerLedger>, ack: Option<bool>)` marks the connect as issued at once, so a test records an earlier loss on the ledger before it calls it. `Os::new(ack)` is `Os::on` with a new ledger. `power_lost` returns `self.ledger.lost_since(&self.mark)`. Count a disconnect when its future is first polled, not when it is created: move `fetch_add` into the `async move` block.
- [ ] **Step 2: Failing tests**, all with paused time, for both `Held::Established` and `Held::PendingConnect`:

| Test | Setup | Expected |
|---|---|---|
| `a_central_that_powered_off_releases_the_link` | loss recorded before `release`, the disconnect never answers | `true`, 0 disconnects, no time passed |
| `a_refused_disconnect_waits_for_the_power_loss` | `ack = Some(false)`; `tokio::join!` of `release` and a future that sleeps 100 ms of paused time and records the loss | `true` after 100 ms |
| `an_unanswered_disconnect_is_overtaken_by_the_power_loss` | `ack = None`, loss after 100 ms | `true` after 100 ms |
| `a_power_loss_before_the_connect_does_not_release` | `record_loss` on the ledger, then `Os::on(ledger, None)` | `false` after `budgets().disconnect` |
| `a_failed_disconnect_is_not_a_release` (exists; add the elapsed time) | `ack = Some(false)`, no loss | `false` after `budgets().disconnect` |
| `an_unavailable_adapter_withholds_the_release_without_disconnecting` (exists; now for both kinds) | `prepare = Some(false)`, no loss | `false`, 0 disconnects |

  And:
  - `held_kind_follows_the_table`: all 16 inputs against design D4, written out as rows.
  - `two_links_of_one_central_are_both_announced`: with paused time, `tokio::join!` of two `release` calls on `Os::on` of one ledger, both with `ack = None`, and a future that records one loss after 100 ms. Each result goes into `finish_with` of its own `ReleaseGate`; both results are `true` and `request()` returns `true` for both gates. Do not use `wait_until` or a thread: those read the wall clock.
  - Keep `an_unacknowledged_pending_connect_never_announces_even_after_the_core_requests_it` and `a_pending_connect_without_a_cancellation_acknowledgement_is_never_released` as they are: they show that a link without a completion stays fenced. That the core refuses a second connect meanwhile is `pending_duplicate_target_connect_is_busy_until_link_released` in `tests/core.rs`.
- [ ] **Step 3:** The test command of Task 1 fails to compile on `power_lost` and `held_kind`.
- [ ] **Step 4: Implement** `release` by the table of design D3. The wait inside the `disconnect` limit is this, in a function of its own:

```rust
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
```

  `release` is then `prepare().await && clock.timeout(budgets.disconnect, completion(os)).await.is_some()` inside the `whole` limit. In `macos.rs`, `NativeLink::power_lost` is `std::future::pending()` for now.
- [ ] **Step 5:** `cargo test --locked` for the whole host crate passes, and `cargo clippy --locked --all-targets -- -D warnings`.
- [ ] **Step 6:** Rewrite the "Release" item of the module text of `macos_link.rs` and the text of `Held::PendingConnect` and `release`: the third completion, why it is no state poll, and that a pending connect is released by an acknowledged disconnect or by the callback. Commit `refactor(native-host): let a power loss complete a link release`.

## Task 3: The hooks in `bluest` (tasks.md 2.1)

**Files:** Modify in `native-bridge/host/vendor/bluest/`: `src/adapter.rs`, `src/corebluetooth/adapter.rs`, `src/corebluetooth/delegates.rs`, `VELES-PATCH.md`, `VELES-PATCH.diff`, `VELES-MANIFEST.sha256`; `native-bridge/host/Cargo.toml` (comment only); `verify/check-vendored-patches.mjs`; `docs/reproducible-builds.md`. Test: `verify/test/vendored-patches.test.mjs`, `native-bridge/host/scripts/test_build_contract.py`.

**Produces** (both `#[cfg(any(target_os = "macos", target_os = "ios"))]` on `bluest::Adapter`):

```rust
pub async fn with_state_observer(observer: impl Fn(bool) + Send + Sync + 'static) -> Option<Self>;
pub async fn connect_device_with(&self, device: &Device, on_issue: impl FnOnce() + Send) -> Result<()>;
```

- [ ] **Step 1: Failing test.** In `vendored-patches.test.mjs`, `lists every patched file`: `VENDORED_BLUEST.patchedFiles`, sorted, equals `src/adapter.rs`, `src/corebluetooth/adapter.rs`, `src/corebluetooth/characteristic.rs`, `src/corebluetooth/delegates.rs`, `src/lib.rs`. Give the set in `check_vendored_patch()` of `test_build_contract.py` (`test_vendored_bluest_patch_provenance_and_licence` calls it) the same five files, and its message "the patched files". Both fail.
- [ ] **Step 2: Keep the pristine files.** Copy the three files to a scratch folder before the first edit, and check their SHA-256 against `VELES-MANIFEST.sha256`.
- [ ] **Step 3: `delegates.rs`.** `CentralDelegateIvars` gets the observer in a small struct `StateObserver(Option<Box<dyn Fn(bool) + Send + Sync>>)` with a `Debug` written by hand, because the ivars derive `Debug`. `CentralDelegate::new(observer: StateObserver)`. `did_update_state` reads `central.state()` once, calls the observer with `state == CBManagerState::PoweredOn`, and then sends the broadcast as before.
- [ ] **Step 4: `corebluetooth/adapter.rs`.** `default()` calls a private constructor that takes a `StateObserver`; `with_state_observer` calls the same one. `connect_device` calls `connect_device_with(device, || {})`, which holds the present body and changes its `dispatch` block: it returns `false` when `central.state()` is not `PoweredOn`, else it calls `on_issue()`, directly after that `connectPeripheral_options`, and returns `true`. On `false` the function returns `AdapterUnavailable` before it creates the guard that cancels. The first state check stays.
- [ ] **Step 5: `src/adapter.rs`.** The two public functions, passing through. Mark every change of the three files with a `VELES PATCH (see VELES-PATCH.md)` comment. Both function texts say that the hook runs on the CoreBluetooth queue and must not call `bluest`.
- [ ] **Step 6: Provenance.** Add the parts of the three files to `VELES-PATCH.diff` in the present format (`--- a/src/…`, `+++ b/src/…`, files in path order), made with `diff -u` from the pristine copies. Update the rows and hashes in `VELES-PATCH.md`, which now says five files, and add items 3 (state observer) and 4 (issue hook). Update the three hashes in `VELES-MANIFEST.sha256` and the count of unpatched entries (60 files, 55 unpatched). Add the three files to `patchedFiles`. "Two patched files" becomes "patched files" in the script's text and in `docs/reproducible-builds.md`. The comment above `[patch.crates-io]` in `native-bridge/host/Cargo.toml` names the hooks and no longer an exact `is_disconnected` state read, which was removed.
- [ ] **Step 7:** `node --test verify/test/vendored-patches.test.mjs`, `node verify/check-vendored-patches.mjs` and `python3 -m unittest discover -s native-bridge/host/scripts -p 'test_build_contract.py'` pass.
- [ ] **Step 8:** Type check for macOS: `rustup target add aarch64-apple-darwin --toolchain 1.98.0`, then `cargo clippy --locked --target aarch64-apple-darwin --lib --bin veles-native-host -- -D warnings` in `native-bridge/host`. When this cannot run on Linux, it runs on the Mac in Task 4 before the commit of that task; say which one ran. Commit `refactor(native-host): report state callbacks and issued connects from bluest`.

## Task 4: The macOS adapter (tasks.md 2.2)

**Files:** Modify `native-bridge/host/src/macos.rs`.

**Consumes:** all of the above.

- [ ] **Step 1:** `fn power() -> &'static PowerLedger` with a `static` `LazyLock` or `OnceLock`. `shared_adapter` creates the central with `Adapter::with_state_observer(|powered_on| if !powered_on { power().record_loss() })`.
- [ ] **Step 2:** `Held` gets `mark: Arc<ConnectMark>`; `kind()` returns `held_kind(self.device.is_some(), self.os_ended, self.connected, self.mark.is_issued())`. `set_up_link` calls `adapter.connect_device_with(&device, { let mark = Arc::clone(&held.mark); move || power().mark_issued(&mark) })`.
- [ ] **Step 3:** `NativeLink` holds the device and the mark, and `power_lost` returns `power().lost_since(&self.mark)`. `release_device` passes the mark on.
- [ ] **Step 4:** Update the module text: "Observed release" names the state callback and the never issued connect; the `bluest` paragraph names the two hooks; the comment above the connect in `set_up_link` says that a connect interrupted by the power-off is completed by the callback. Remove the last sentence of the module text, "Nothing in this file has been executed on a Mac by this change".
- [ ] **Step 5: On the Mac.** `homepc --host mac status`; look with `ListAgents` for other device work. Copy `native-bridge/host` with `homepc --host mac sync`; note that `sync` deletes files on the Mac that are not in the source, so keep outputs in another folder. Run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`, each in its own call and in the background when it takes longer than two minutes. Expected: all pass.
- [ ] **Step 6:** `./gradlew bridgeHostFormat bridgeHostLint bridgeHostTest` on Linux passes. Commit `fix(native-host): bring every phone back after Bluetooth off and on on macOS`.

## Task 5: Proof on the Mac (tasks.md 3.1, 3.2, 3.3)

**Files:** Create `docs/evidence/otp-257-radio-off/{README.md,links-1,links-2,search-1,search-2,cases}`.

- [ ] **Step 1: Setup.** Build the extension with `npm run build` in `web-extension`. On the Mac: a folder for this issue with the built extension, a new Chrome for Testing profile, and the host built with `VELES_ALLOWED_ORIGINS=chrome-extension://<id>/`, the id read from Chrome's extension page. Pack the host with `native-bridge/host/scripts/macos-test-bundle.sh` in the logged-in session (`gui_run` of `/opt/homepc/bin/common.sh`), and compare the designated requirement with the baseline of the rule; on a difference stop and ask. The manifest goes only into `NativeMessagingHosts` of the test profile. No Bluetooth prompt may appear.
- [ ] **Step 2: The radio switch.** Turn Bluetooth off and on with `IOBluetoothPreferenceSetControllerPowerState(0 or 1)` of the IOBluetooth framework, called by a small Swift program in the logged-in session, and read the state back with `system_profiler SPBluetoothDataType`. Before the first switch check that no Bluetooth keyboard, mouse or headset is connected and that nobody uses the Mac (`HIDIdleTime`); else ask. Whatever happens, the last step turns Bluetooth on.
- [ ] **Step 3: Phones.** Wake both, open the Veles test build that is installed, turn sharing on, pair both with the page. Note the earlier state (sharing off, no paired device).
- [ ] **Step 4: Cases** for `npm run device-matrix` with `VELES_BROWSER_CDP`, both from the case files of `docs/evidence/otp07-follow-up/cases/windows/`:
  - `radio-links`: open; both phones connected; pause for radio off; "Turn Bluetooth on" is shown; pause for radio on; picture.
  - `radio-search`: open; both phones connected; `open_pairing`; `scan_state`; pause for radio off; the text; pause for radio on; picture; `close_search`.
  - No case clicks a phone's "Connect" or "Reconnect" between radio off and the last picture. Each case ends with a "Disconnect" for both phones, so that the judgement can be clean.
- [ ] **Step 5: Four runs**, each case twice. The radio stays off for 10 s. After radio on, wait at most 60 s for both rows. Pass, for each run: both phones have a new `connected`; only port 1 exists; no `connect` after the radio was back ends in `busy/already_connected`; the judgement is clean, and at no time do two open handles have the same address. A failure is a defect: back to the failing task, never a repeat until it passes. Keep the logs of failed runs and name them.
- [ ] **Step 6: Evidence.** `README.md`: machine, macOS version, phones, hashes of host, extension and tool, the table of the runs with times of `disconnected` and `connected`, the measurements of `brainstorm.md`, and what was not measured (states other than `poweredOff`). Search all files for addresses, serial numbers, ids and names before the commit.
- [ ] **Step 7: Restore.** Bluetooth on; phones unpaired, sharing off, screen off; the folder of this issue, the profile and the manifest removed from the Mac; `homepc --host mac session end` and `homepc session end` when no other thread uses the devices. Commit `docs(evidence): macOS radio off and on for #257`.

## Task 6: Documentation, follow-up, gate (tasks.md 4.1, 4.2, 4.3)

- [ ] **Step 1:** `docs/otp-07-connector.md`: the line that calls the macOS radio case failed and open gets the date of the resolution, the link to the new evidence and #257. The older results stay as they were recorded.
- [ ] **Step 2:** `native-bridge/host/README.md`: the macOS item of "Runtime": the two hooks of `bluest`; remove "an exact `Disconnected` state read", which the patch notes say was removed; replace "it has not been linked or executed" by a link to the evidence of Task 5.
- [ ] **Step 3: Follow-up.** Read `set_up_link` again: when the phone ends the link during discovery, `bounded` drops the disconnect event, `connected` stays set, and `release` asks for a disconnect that macOS may not answer. When that is still so, file an issue by `docs/project-board.md` and the skill `task-run` (follow-up work), say that it is read from the code and not tried, and list it in the pull request.
- [ ] **Step 4:** `python3 -I verify/complexity/cli.py show` for the changed Rust and test files names no function above 15.
- [ ] **Step 5:** `node .agents/harness/verify-gate/cli.mjs run task-end` passes for HEAD. Commit the documents before it: `docs(native-host): describe the release rule at a radio power-off`.

After the archive, the new capability gets its page `docs/dev/specs/native-link-release.mdx` and its entry in the site's navigation, in the same pull request, as `multi-peer-isolation` has them.
