Planning: detailed

# Native Host Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the eighteen Rust functions of the native host above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks and effects stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `5777fce` and is kept in `patches/`.

**Tech Stack:** Rust 1.98.0 (edition 2024), cargo, the `windows` crate, Gradle, Chrome with Native Messaging.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no new public item, no dependency change.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion of a test is changed or removed.
- Never regenerate, replace or commit a signing key.
- Run commands from the repository root unless a step names a folder.

## Review Focus

No unit test runs the first four cases, because they need the Windows radio. Task 6 runs them where a person can cause them; the review of Task 3 compares the rest with `design.md`.

- The user stops a search just after it began: the watcher is stopped, and a new search works.
- The phone goes away while the link is set up or while codes are sent: the link closes once, and a new link opens.
- A phone's link has a small MTU or no Veles service: the connect attempt fails and nothing stays open. Reviewed, not run.
- A write fails: later writes on that link are refused, never replayed. Reviewed, not run.
- A request has a wrong field, handle or stage: the same error as before. `tests/protocol.rs` pins it.

## Order and intermediate states

Tasks 1 to 4 each take their own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. They touch different files, so after every task the branch builds and all checks pass. Tasks 5 and 6 change no code unless they find a fault.

Prepare once: in `native-bridge/host/` run `rustup show active-toolchain`, then `rustup target add x86_64-pc-windows-msvc`.

To apply a patch, run `git apply openspec/changes/pay-down-native-host-complexity/patches/<name>`. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request.

**Check commands of Tasks 1 to 4:**

- `./gradlew bridgeHostFormat bridgeHostLint bridgeHostTest`
- in `native-bridge/host/`: `CARGO_TARGET_DIR=../../build/native-bridge/host-target cargo clippy --locked --all-targets --target x86_64-pc-windows-msvc -- -D warnings`
- `python3 -I verify/complexity/cli.py check --full`

Expected: all pass, with `complexity: PASS`. Run the last one beside the others; the first two share a target folder.

---

### Task 1 (tasks.md 1.1): Split the request parser and the reassembler

**Files:**
- Modify: `protocol.rs`, `strict_json.rs` and `fragment.rs` in `native-bridge/host/src/`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-envelope-and-fragments.patch`

**Interfaces:** nothing public changes. Produces, private to each file:

| File | Function or type | Taken from |
|---|---|---|
| `protocol.rs` | `type Refusal = (ErrorCode, &'static str)`, `const SCHEMA: Refusal`; the code and the stage | `parse_request` |
| | `pre_ready_body(kind, object)`, `ready_body(kind, object, api_version)`, `send_body(object)`, each `Result<RequestBody, Refusal>` | same |
| | `start_scan_body(object)`, `stop_scan_body(object)`, `connect_body(object)`, `disconnect_body(object)`, each `Option<RequestBody>`; `None` is `SCHEMA` | same |
| | `handle_field(object, key) -> Option<String>` | its closure `handle_of` |
| `strict_json.rs` | `stays_in_string(byte: u8, escaped: &mut bool) -> bool` | `exceeds_nesting_limit` |
| `fragment.rs` | `Reassembler::start(&mut self, id, length, now) -> Option<PushOutcome>`; `None` when the transaction is open | `push` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Request", "Nesting" and "First fragment" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes `parse_request`, `exceeds_nesting_limit` and `Reassembler.push`.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the four files: `refactor(native-host): split the request parser and the reassembler`.

### Task 2 (tasks.md 1.2): Split the event admission

**Files:**
- Modify: `ingress.rs`, `admission.rs` and `core.rs` in `native-bridge/host/src/`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-events.patch`

**Interfaces:** nothing public changes. Produces, private:

| File | Function | Taken from |
|---|---|---|
| `ingress.rs` | `Shared::commit_shutdown(state, generation)`, `commit_scan_control(state, scan, event)`, `commit_advertisement(state, scan, device)`, `commit_connected(state, conn, capacity, platform_hint)`, `commit_link_control(state, conn, event)`, each `EmitStatus` | `commit` |
| `admission.rs` | `AdmissionGate::stage(state: &mut State, event) -> Push` | `apply` |
| `core.rs` | `Core::stop_capped_scans(&mut self, now: Instant)` | `on_tick` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Ingress", "Gate" and "Tick" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes `Shared.commit`, `AdmissionGate.apply` and `Core<B>.on_tick`.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the four files: `refactor(native-host): split the event admission`.

### Task 3 (tasks.md 1.3): Split the Windows adapter

**Files:**
- Modify: `native-bridge/host/src/winrt.rs`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-winrt.patch`

**Interfaces:** nothing public changes. Produces, private:

| Function | Taken from |
|---|---|
| `await_scan_start(watch: ScanWatch, cancelled: &AtomicBool, stop_error: &AtomicI32) -> Result<ScanWatch, Failure>` | `prepare_scan` |
| `await_usable_mtu(session: &GattSession, cancel: &AtomicBool) -> Result<usize, Failure>` | `set_up_link` |
| `find_characteristic(service: &GattDeviceService, uuid, needed, cancel, deadline) -> Result<GattCharacteristic, Failure>` | its closure `characteristic` |
| `write_batch(link: &Link, shared: &LinkShared, send, frames: &[Payload], poisoned: bool) -> bool`; returns whether the link is poisoned now | `run_link` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Windows scan" and "Windows link" in `design.md`, line by line: no test covers this file.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes `prepare_scan`, `run_link` and `set_up_link`.
- [ ] **Step 3: Run the check commands.** The Windows clippy run is the one that compiles this file.
- [ ] **Step 4: Commit** the two files: `refactor(native-host): split the Windows scan and link steps`.

### Task 4 (tasks.md 2.1): Split the tests and the smoke driver

**Files:**
- Modify: `admission.rs`, `fragmentation.rs`, `ingress_contention.rs` and `support/adversarial.rs` in `native-bridge/host/tests/`, `native-bridge/host/fuzz/src/bin/smoke.rs`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-tests-and-smoke.patch`

**Interfaces:** `fragment_stream(data: &[u8]) -> FragCensus` keeps its signature. Produces, private:

- `support/adversarial.rs`: `RefModel::conflict`, `RefModel::start`, `Model::apply_effect`; `struct FragRun` with `new`, `step`, `next_frames`, `advance_clock`, `clear_or_replace`, `fill_burst`, `deliver`, `check_completion`, `check_state`, `finish`.
- `admission.rs`: `assert_failed_closed_in_order`, `take_credit`. `fragmentation.rs`: `frames_of`, `check_frozen_trace`, `check_canonical_completion`. `ingress_contention.rs`: `produce_link_events`, `blast`, `record_fragment`.
- `smoke.rs`: `budget_spent`, `next_input`, `save_crasher`.

- [ ] **Step 1: Record the smoke result before the patch.** In `native-bridge/host/fuzz/` run `CARGO_TARGET_DIR=../../../build/native-bridge/host/fuzz-target cargo build --locked --release --bin smoke`. Then run the built `smoke --target <t> --seed 7 --execs 3000` for `strict_envelope`, `fragment_stream` and `core_sequence`, and keep the three lines outside the repository.
- [ ] **Step 2: Apply the patch** and check that every assertion that leaves a function arrives in another one.
- [ ] **Step 3: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the last nine Rust lines of `native-bridge/host/`.
- [ ] **Step 4: Run the check commands**, and in `native-bridge/host/fuzz/` `cargo fmt --check` and, with the target folder of Step 1, `cargo clippy --locked --release --bin smoke -- -D warnings`. Expected: all pass.
- [ ] **Step 5: Repeat Step 1.** Expected: the three lines are the same except for `elapsed_ms`, with `"findings":0`.
- [ ] **Step 6: Commit** the six files: `test(native-host): split the complex tests and the smoke driver`.

### Task 5 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep 'native-bridge/host/.*\.rs' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run** the check commands and `./gradlew bridgeHostToolchainCheck bridgeHostBuild`. Expected: all pass.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says. CI compiles and tests the host on Windows and macOS.

### Task 6 (tasks.md 3.2): Chrome on Windows with a phone

Load the `homepc` skill first and run `homepc ensure`. Use the NE2215, or the OnePlus 6T when another run holds it. When no phone or the computer can be reached, ask the owner as `task-run`'s Park says; never report the run as done.

- [ ] **Step 1: Prepare the phone and Chrome** as Task 20, Steps 1 and 2, of `openspec/changes/archive/2026-12-25-otp-17-chrome-connector-ux/plan.md` says, with one phone and only the development build. The phone setup itself is in Task 10, Steps 1 and 2, of `openspec/changes/archive/2026-12-23-otp-13-memory-buffer-delivery-policies/plan.md`; the Chrome setup is in `docs/otp-12-gate-b-runbook.md` "Common commands" and `docs/otp-10-physical-runs.md`. The phone's build must match `master`; compare certificates before an install, and on a signer mismatch stop and ask. Never clear app data. Never write a pairing code, OTP, key or installation id into a record.
- [ ] **Step 2: Build this commit's host on the PC** with `cargo build --locked --release --bin veles-native-host` in `native-bridge/host/` and the development extension's origin in `VELES_ALLOWED_ORIGINS` (`native-bridge/host/README.md` "Launch contract"), and register it. Record the SHA-256 of the executable, and check that the running process is that file: the run proves nothing with an older host.
- [ ] **Step 3: Run the scenarios**, posting test notifications with a new six-digit code each time, the phone unlocked and its display on:

| Scenario | Expected | Split code it runs |
|---|---|---|
| Open the page | the bridge's version and `Connector ready.` | `hello`, first request checks |
| Search | the phone is listed | `start_scan`, `await_scan_start`, advertisements |
| Stop search at once after Search, three times, then Search again | each search ends; the last one lists the phone | `stop_scan`, cancel during the start, scan release |
| Pair the phone from the page | it connects without another click | `connect`, MTU wait, characteristics, `write_batch` |
| One OTP, then three in quick order | one card per code | fragments, gate, ingress, reassembler |
| Refresh | still one card per code | `send`, write completions |
| Disconnect, then Connect | the row changes each time, and a new OTP arrives | `disconnect`, link release |
| Turn the phone's Bluetooth off while connected; turn it on, start sharing, connect | the session ends; then a new OTP arrives | lost link, new link |
| Choose Connect and turn the phone's Bluetooth off at once | the attempt fails; with Bluetooth on, a later one connects | failed set-up, partial release |
| Leave a search running for more than five minutes | it ends by itself; a new search works. The page has the same limit, so either side may end it; `scan_300s_cap_expires_unsolicited_and_stops_backend` in `tests/core.rs` pins the host's side | `stop_capped_scans` |
| Close the connector page | no `veles-native-host` process stays | shutdown, `commit_shutdown` |

When a scenario differs from the expected result, repeat it with a host built from the base commit before you call it a fault of this change.

- [ ] **Step 4: Read** the console of the connector page and its diagnostics for the whole run. Expected: no uncaught exception and no `protocol_violation`.
- [ ] **Step 5: Restore** the phone's settings and listener access, remove a test pairing that is left on either side, stop sharing, restore the host's registry entry, remove the run folder and run `homepc session end`. Record the commit, the host's hash, phone, Android, Windows and Chrome versions and each result for the pull request.

## Pull request

The title is `refactor(native-host): pay down the Rust complexity`. The body holds `Closes raidenyn/veles-android#216`, the scores before and after, the Chrome run and the entries under "Decided without you" in `brainstorm.md`.
