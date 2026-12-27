Planning: detailed

# Release links dropped in setup: Implementation Plan

> **For agentic workers:** this plan runs through `openspec-apply-change` and the schema's apply block, executor `superpowers:executing-plans`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** On macOS a phone that ends the link while the host sets it up can be connected again on the same host process.

**Architecture:** The vendored `bluest` reports each ended link and failed connect from the CoreBluetooth callback. The portable ledger in `macos_link.rs`, which already orders power losses against connects, records them for each phone. `release` accepts a report that came after this link's connect.

**Tech Stack:** Rust 1.98.0 (edition 2024 in the host, 2021 in `bluest`), objc2-core-bluetooth, tokio (macOS and tests only), Node 22 for the provenance check.

**Spec:** [spec.md](specs/native-link-release/spec.md), [design.md](design.md), [brainstorm.md](brainstorm.md)

## Global Constraints

- A release counts only through a native completion. No state poll, no timer and no error of an own request may become one.
- No new dependency. `macos_link.rs` uses the standard library only.
- New functions score at most 15 on cognitive complexity: `python3 -I verify/complexity/cli.py show <files>`. `scan_main` is at 15 and `run_link` at 13; do not add branches there.
- New tests do not sleep and do not read the wall clock: manual polling or `#[tokio::test(start_paused = true)]`.
- Cargo's target folder is `build/native-bridge/host-target`: `export CARGO_TARGET_DIR=$PWD/build/native-bridge/host-target` at the repository root.
- An observer runs on the CoreBluetooth queue and must not call `bluest`, `Device::id()` included.
- macOS runs follow `.agents/rules/native-bridge-test-app-tcc.md`: the bundle identity of `macos-test-bundle.sh`, the grant that exists, no reset.
- Commit subjects are Conventional Commits; read `.agents/hooked-rules/repo-commit-types.md` before the first commit.

## Review Focus

1. The report arrives before the release starts, the measured case: released, with no disconnect issued. Test in Task 1, `a_link_the_phone_ended_is_released_without_a_disconnect`.
2. The phone drops again after it came back: the first report must not release the second link. Test in Task 1, `an_end_before_the_connect_never_counts`.
3. Two phones, one drops: the other stays reserved. Tests in Task 1, `an_end_of_another_phone_never_counts` and `another_phones_end_does_not_release`.
4. The phone ends the link while the host's own disconnect waits or was refused. Test in Task 1, `an_end_during_the_release_releases`.
5. The two sides write the phone's identifier differently, so no report ever matches: both use `DeviceId::to_string()`. No test without macOS; the runs of Task 3 fail when it is wrong.

Order: Task 2 needs the interface of Task 1, Task 3 the host of Task 2. Task 1 renames what `macos.rs` uses, so it updates the names there too, and every commit compiles. After Task 1 the host behaves as before, because nothing on macOS calls `record_end` yet.

---

## Task 1: The ledger and the release (tasks.md 1.1)

**Files:** Modify `native-bridge/host/src/macos_link.rs`, `native-bridge/host/src/macos.rs` (names only); test `native-bridge/host/tests/macos_link.rs`.

**Produces:**

```rust
#[derive(Debug, Default)] pub struct LinkLedger;   // was PowerLedger
#[derive(Debug, Default)] pub struct ConnectMark;
impl LinkLedger {
    pub fn record_loss(&self);
    pub fn record_end(&self, link: &str);
    pub fn mark_issued(&self, link: &str, mark: &ConnectMark);
    pub fn ended_since<'a>(&'a self, mark: &'a ConnectMark) -> EndedSince<'a>; // was lost_since, LostSince
    pub fn waiting(&self) -> usize;
}
impl ConnectMark { pub fn is_issued(&self) -> bool; }
pub trait OsLink { fn ended(&self) -> impl Future<Output = ()> + Send; /* was power_lost; prepare and disconnect stay */ }
```

- [ ] **Step 1: Renames.** Apply the renames above in the three files, and give `mark_issued` its `link` argument, unused by the ledger for now. Add `record_end` with an empty body, so that the tests of the next steps compile. In `macos.rs` `power()` becomes `ledger()`, and the issue hook passes `id.to_string()` (`id` is the `DeviceId` in `set_up_link`). In the tests the fake `Os` marks its connect as `PHONE = "phone-a"`. `cargo test --locked --manifest-path native-bridge/host/Cargo.toml --test macos_link` passes with the old assertions unchanged.
- [ ] **Step 2: Failing ledger tests,** with the helpers `counting`, `poll_with` and `woken` that exist.

| Test | Steps and assertions |
|---|---|
| `an_end_after_the_connect_counts` | mark `a`, `record_end("a")`, first poll of `ended_since` is `Ready` |
| `an_end_before_the_connect_never_counts` | mark `first` for `a`, `record_end("a")`, mark `second` for `a`: `ended_since(&second)` is `Pending`; `record_end("a")` again, it is `Ready` |
| `an_end_of_another_phone_never_counts` | mark `a` and `b`, poll `a` `Pending`, `record_end("b")`: `a` is still `Pending` and `waiting()` is 1; `record_end("a")`, `a` is `Ready` |
| `an_end_of_an_unknown_link_is_ignored` | `record_end("a")`, mark `a`, poll is `Pending` |
| `an_end_wakes_its_waiter` | mark `a`, poll `Pending`, `record_end("a")`: woken once, then `Ready` |

- [ ] **Step 3: Failing release tests,** `start_paused`, each for both values of `BOTH`.

| Test | Steps and assertions |
|---|---|
| `a_link_the_phone_ended_is_released_without_a_disconnect` | `Os::new(None)`, `record_end(PHONE)`, `release` is `true` with `disconnects == 0` and no time passed |
| `an_end_during_the_release_releases` | for `ack` `None` and `Some(false)`: `record_end(PHONE)` after `LOSS_AFTER`, like `release_with_a_loss`; the outcome is `(true, LOSS_AFTER)` |
| `another_phones_end_does_not_release` | two `Os` on one ledger, marked `PHONE` and `"phone-b"`; `record_end("phone-b")`; `release` of the first is `false` after `budgets().disconnect`; its `ReleaseGate` after `finish_with(false)` answers `request()` with `false` |

- [ ] **Step 4:** Run the command of Step 1. The tests that expect `Ready` or `true` fail; the ones that expect `Pending` or `false` may pass already.
- [ ] **Step 5: Implement** by design D1. The state gets `ends: HashMap<String, u64>`; the mark holds `Issued { link, losses, ends }`. `mark_issued` does nothing for a mark that is set. `record_loss` and `record_end` share one private function that takes the wakers out and wakes them after the lock is released. `record_end` returns early for an unknown link. `release` and `completion` change only in the name `ended`.
- [ ] **Step 6:** All tests of the file pass, and `cargo clippy --locked --all-targets --manifest-path native-bridge/host/Cargo.toml -- -D warnings` is clean.
- [ ] **Step 7:** Rewrite the "Release" item of the module text, the texts of `Held::Nothing`, `Held::PendingConnect` and `release`, and the section title "power losses": the ledger records the ends that the system reported for one phone, and power losses for all; only the CoreBluetooth callbacks may call `record_loss` and `record_end`. Commit `refactor(native-host): record system-reported link ends in the ledger`.

## Task 2: The observers and the adapter (tasks.md 2.1, 4.1)

**Files:** Modify in `native-bridge/host/vendor/bluest/`: `src/adapter.rs`, `src/corebluetooth/adapter.rs`, `src/corebluetooth/delegates.rs`, `VELES-PATCH.md`, `VELES-PATCH.diff`, `VELES-MANIFEST.sha256`; `native-bridge/host/src/macos.rs`; `native-bridge/host/Cargo.toml` (comment, only if it names the observer); `native-bridge/host/README.md`.

**Consumes:** `LinkLedger::{record_loss, record_end}` of Task 1.

**Produces** (`#[cfg(any(target_os = "macos", target_os = "ios"))]` on `bluest::Adapter`, in place of `with_state_observer`):

```rust
pub async fn with_observers(
    on_state: impl Fn(bool) + Send + Sync + 'static,
    on_end: impl Fn(DeviceId) + Send + Sync + 'static,
) -> Option<Self>;
```

- [ ] **Step 1: Pristine files.** Copy the three source files to a scratch folder and reverse-apply `VELES-PATCH.diff` there. Their SHA-256 must equal the pristine column of `VELES-PATCH.md`.
- [ ] **Step 2: `delegates.rs`.** `StateObserver` becomes `Observers { on_state: Option<Box<dyn Fn(bool) + Send + Sync>>, on_end: Option<Box<dyn Fn(DeviceId) + Send + Sync>> }` with its hand-written `Debug`. `didDisconnectPeripheral` and `didFailToConnectPeripheral` call `on_end` as their first statement, before any broadcast. The identifier is `DeviceId(Uuid::from_bluetooth_bytes(&peripheral.identifier().as_bytes()[..]))`, as `DeviceImpl::id` builds it, but without `dispatch`.
- [ ] **Step 3: Both `adapter.rs`.** `with_observers` in place of `with_state_observer`; `default()` passes no observers. Keep the `VELES PATCH (see VELES-PATCH.md)` comments, and say at `with_observers` that both observers run on the CoreBluetooth queue and must not call `bluest`.
- [ ] **Step 4: `macos.rs`.** `shared_adapter` calls `Adapter::with_observers` with the present state closure and `|id| ledger().record_end(&id.to_string())`. Update the module text ("Observed release", the `bluest` paragraph) and the comment above the connect in `set_up_link`: an end that the system reports in any phase is in the ledger.
- [ ] **Step 5: Provenance.** Make the parts of the three files in `VELES-PATCH.diff` again with `diff -u` from the pristine copies, in the present format and order. Update the three patched hashes in `VELES-PATCH.md` and `VELES-MANIFEST.sha256`. Item 3 of the patch notes names both observers. The lists of patched files do not change.
- [ ] **Step 6:** These pass; run them in one call, side by side: `node --test verify/test/vendored-patches.test.mjs`, `node verify/check-vendored-patches.mjs`, `python3 -m unittest discover -s native-bridge/host/scripts -p 'test_build_contract.py'`.
- [ ] **Step 7: On the Mac.** `homepc --host mac status`, and `ListAgents` for other device work. The host tests read `../../protocol/v1`, so copy a folder that holds `native-bridge/host` and `protocol/v1` at their paths, with `homepc --host mac sync <folder> veles-259-src`. In `~/homepc/work/veles-259-src/native-bridge/host`, with `CARGO_TARGET_DIR` set to `~/homepc/work/veles-259-target` because `sync` deletes files that are not in the source, run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`. All pass.
- [ ] **Step 8:** The macOS item of "Platform status (this task)" in the host README names the reports of ended links and failed connects next to the state callback, and links the evidence of Task 3. `./gradlew bridgeHostFormat bridgeHostLint bridgeHostTest` passes on Linux. Commit `fix(native-host): reconnect a phone that dropped the link during setup on macOS`.

## Task 3: Proof on devices (tasks.md 3.1 to 3.4)

**Files:** Modify `docs/evidence/otp-259-drop-in-setup/README.md`, `SHA256SUMS`; create `after/` there.

- [ ] **Step 1: The phone app.** From `docs/evidence/otp-259-drop-in-setup/tools`, in a scratch folder: put `Main.java` under `src/local/probe/dropper/`, then `javac` (17, `android-35/android.jar`), `d8 --min-api 33`, `aapt2 link` with the manifest, add `classes.dex`, `zipalign`, `apksigner` with `~/.android/debug.keystore`. Install it on the OnePlus 6T with `adb install --no-incremental`, and grant `BLUETOOTH_CONNECT` and `BLUETOOTH_ADVERTISE` with `pm grant`. Start it with `am start -n local.probe.dropper/.Main` and `--ei drop <ms, -1 = never> --ei extra <more characteristics> --ei times <links to drop>`.
- [ ] **Step 2: The host.** On the Mac, in the folder of Task 2 Step 7, build the host with `cargo build --locked --release --bin veles-native-host` and `VELES_ALLOWED_ORIGINS=chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/`, and `host-driver.swift` with `swiftc -O`. Pack them with a copy of `macos-test-bundle.sh` that also copies the host to `Contents/MacOS/veles-host-under-test` and signs it with the same certificate and `--identifier me.nagaev.veles.debug` before the app is signed; the driver is the bundle's main executable. Run it in the logged-in session (`gui_run` of `/opt/homepc/bin/common.sh`, which is zsh). `codesign -d -r-` must equal the baseline of the rule; on a difference stop and ask. Start each run with `open -n -W <app> --args <log> <attempts> <gap in seconds>`.
- [ ] **Step 3: Subscription, two runs.** Phone `--ei drop 0 --ei times 1`, driver `2 5`. Pass: the first `connect` fails at `subscribe`, the second is `connected`, the host exits with 0. Logs `after/sub1.log`, `after/sub2.log`.
- [ ] **Step 4: Characteristic discovery.** Phone `--ei drop -1 --ei extra 1200`, driver `2 5`. One second after the app logs `new=2` run `am crash com.android.bluetooth` on the phone. Pass: the first `connect` fails at `gatt_profile`, the second is not answered `busy`, the host exits with 0. The phone may have a new address after the crash, so the second `connect` may fail in another stage. A run counts only when the first `connect` failed; Android ignores a second crash soon after the first, so wait a few minutes or restart the phone's Bluetooth between tries. Log `after/crash1.log`.
- [ ] **Step 5: Chrome.** Set up as in Task 5 Step 1 of `openspec/changes/archive/2026-12-27-release-links-on-radio-off/plan.md`: extension from `npm run build`, a new Chrome for Testing profile, the host built for the extension's id in the unchanged test bundle. Pair one phone with the Veles test build. Case for `npm run device-matrix`: open; connected; pause for sharing off; pause for sharing on; the text "Connected"; "Disconnect". Pass: connected again without a click in the browser within 2 minutes, one port only, no `already_connected`, the judgement is clean.
- [ ] **Step 6: Evidence.** Add to the README an "After the change" table with the same columns, the commit and SHA-256 of the host, the Chrome run, and what was not measured. Correct the sentence that calls the state "before the change". Search all files for addresses, serial numbers, ids and names. Make `SHA256SUMS` again.
- [ ] **Step 7: Restore.** Uninstall `local.probe.dropper`; Bluetooth on, the phone unpaired, sharing off, screen off; on the Mac remove the folders `veles-259*` in `~/homepc/work`, all made for this issue, the profile and the manifest. `homepc --host mac session end`, and `homepc session end` when no other thread uses the devices. Commit `docs(evidence): macOS links dropped during setup for #259`.

A failed run is a defect: go back to the task that owns it, never repeat until it passes. Keep the log of a failed run and name it.

## Task 4: Gate (tasks.md 4.2)

- [ ] **Step 1:** `python3 -I verify/complexity/cli.py show` for the changed Rust files names no new function above 15.
- [ ] **Step 2:** `node .agents/harness/verify-gate/cli.mjs run task-end` passes for HEAD.
