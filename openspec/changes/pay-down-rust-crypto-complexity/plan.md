Planning: detailed

# Rust Crypto Core Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the three Rust functions above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks and effects stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `7e90df4` and is kept in `patches/`.

**Tech Stack:** Rust 1.98.0 (edition 2024), wasm-pack, cargo-ndk, Gradle, Android instrumentation tests, Chrome MV3.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- Every assertion of an existing test stays; new tests use no real time.
- Clippy passes with denied warnings.
- Never regenerate, replace or commit a signing key.
- Run commands from the repository root unless a step names another folder. Direct Cargo commands run in `rust/` with `CARGO_TARGET_DIR` set to the root's `build/rust/target`.

## Review Focus

Task 1 pins each of these cases, which no test pinned before:

- An oversized or wrong-version command names a live handle: the execution is destroyed. A malformed start destroys nothing.
- An execution is used shortly before its 300 seconds end: the use does not extend its life. A clock that steps back ends it.
- A start is refused: it uses up no handle. In a full registry a bad code gets 4, a bad role gets 1.
- Finish and close end the execution, a finish with extra bytes too.
- A conformance start with a bad input in a full registry gets 1, a good one 4.

## Order and intermediate states

Task 1 changes tests only, and they pass on the unsplit code. Tasks 2 and 3 each take their own functions off the
baseline in the same commit, because the check fails when the baseline and the code disagree. After every task the
branch builds and all checks pass. Tasks 4 and 5 change no code unless they find a fault.

To apply a patch, run `git apply openspec/changes/pay-down-rust-crypto-complexity/patches/<name>`, in the order of the
numbers. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the
"Decisions" of `design.md`, and list that in the pull request. The patches do not contain `verify/complexity/baseline.tsv`.

**Check commands of Tasks 2 and 3.** In `rust/`, one after the other because they share a target folder:

```bash
cargo fmt --all -- --check
cargo test --workspace --locked
cargo test --workspace --locked --features conformance
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo clippy --workspace --all-targets --locked --features conformance -- -D warnings
```

From the root, at the same time: `python3 -I verify/complexity/cli.py check --full`. Expected: no warning; 15 unit tests
and 8 fixture tests pass, 18 and 8 with `conformance` (one benchmark is ignored each time); `complexity: PASS`.

---

### Task 1 (tasks.md 1.1): Characterization tests

**Files:**
- Test: `rust/veles-crypto/src/api_tests.rs`
- Patch: `patches/1-characterization-tests.patch`

**Interfaces:** produces the test helper `confirmed_pair(r: &mut Registry) -> [Vec<u8>; 2]`, the handles of a confirmed A and B.

- [ ] **Step 1: Apply the patch.** It adds these tests:

| Test | Asserts |
|---|---|
| `oversized_or_unversioned_command_destroys_only_a_referenced_handle` | version 2 and 4106 bytes, each with opcodes 1, 2, 5 and 127: the answer is `[1]`; a close afterwards gives `[0]` for opcode 1 and `[1]` for the others |
| `finish_and_close_end_the_execution` | a finish with an extra byte gives `[1]` and ends the execution; after a good finish (17 bytes) and after a close, another close gives `[1]` |
| `use_does_not_extend_the_lifetime_and_a_clock_step_back_ends_it` | start at 10 s, exchange and confirm at 309.999 s succeed, finish at 310 s gives `[1]`; a start at 10 s is gone at 9 s |
| `refused_start_uses_no_handle_and_capacity_is_checked_before_the_code` | after two refused starts the handles are 1 to 8; in the full registry a bad code gives `[4]`, a bad role and a short start `[1]` |
| `conformance_start_checks_its_input_before_the_capacity` (feature `conformance`) | in a full registry an input without the lengths gives `[1]`, a complete one `[4]` |

- [ ] **Step 2: Run them on the unsplit code.** In `rust/`: `cargo test --workspace --locked --features conformance` and `cargo fmt --all -- --check`. Expected: 18 unit tests pass. They describe today's behaviour, so a failure means that the test is wrong.
- [ ] **Step 3: Commit** `test(rust): pin the pairing registry branches before the split`.

### Task 2 (tasks.md 2.1): Split the command dispatcher

**Files:**
- Modify: `rust/veles-crypto/src/api.rs`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-registry.patch`

**Interfaces:** `dispatch_at(&mut self, input: &[u8], now: Duration) -> Vec<u8>` keeps its signature. Produces, private in `api.rs`:

| Function | Holds |
|---|---|
| `Registry::refuse(&mut self, input: &[u8]) -> Vec<u8>` | the answer to a malformed command |
| `Registry::free_handle(&self) -> Option<u64>` | the capacity check and the next handle |
| `Registry::admit(&mut self, handle: u64, now: Duration, pairing: Pairing) -> Vec<u8>` | storing a new execution and its answer |
| `Registry::start(&mut self, input: &[u8], now: Duration) -> Vec<u8>` | opcode 1 |
| `Registry::start_conformance(&mut self, input: &[u8], now: Duration) -> Vec<u8>` | opcodes 127 and 128, only with the `conformance` feature |
| `Registry::advance(&mut self, input: &[u8]) -> Vec<u8>` | every other opcode |
| `handle_of(input: &[u8]) -> Option<u64>` | bytes 2 to 9 as a handle |
| `step(pairing: &mut Pairing, opcode: u8, body: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error>` | exchange, confirm, finish, close |

- [ ] **Step 1: Apply the patch** and compare it with each rule under "Decisions" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the `api.rs` line.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** both files: `refactor(rust): split the pairing command dispatcher`.

### Task 3 (tasks.md 2.2): Split the test functions

**Files:**
- Modify: `rust/veles-crypto/src/spake2_tests.rs`, `rust/veles-crypto/tests/protocol_fixtures.rs`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-tests.patch`

**Interfaces:** produces, private to each file:

| File | Functions and types |
|---|---|
| `spake2_tests.rs` | `struct Vector<'a> { w, ctx, ids }`, `anchor_vector(input: &Value) -> Vector<'_>`, `pairing_vector(input: &Value, out: &Value) -> Vector<'static>`, `assert_exchange_matches(vector: &Vector, input: &Value, out: &Value)` |
| `protocol_fixtures.rs` | `base64_pad_count(bytes: &[u8]) -> Result<usize, &'static str>`, `base64_index(byte: u8) -> Result<u32, &'static str>`, `base64_bytes(bytes: &[u8]) -> Result<Vec<u8>, &'static str>` |

- [ ] **Step 1: Apply the patch** and check in its diff that every removed assertion and every error text is added again.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the last two `rust/` lines, and `grep '^rust/' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the three files: `test(rust): split the fixture decoder and vector tests`.

### Task 4 (tasks.md 3.1): Checks

- [ ] **Step 1: Run** `./gradlew rustFormat rustLint rustTest rustWasmConformanceTest`. Expected: BUILD SUCCESSFUL; the output holds `WASM pairing boundary (production) PASS`, `WASM pairing boundary (conformance) PASS` and `PASS` for the entropy, expiry, memory and erasure runs.
- [ ] **Step 2: Run both consumers on the host.** `npm ci` in `web-extension/`, then from the root `./gradlew sessionLoopbackCheck`, which pairs the Kotlin phone engine over the host JNI library with the TypeScript client over WASM. Then, side by side, `npm test` in `web-extension/` and `./gradlew :app:testDebugUnitTest` in `android/`. Expected: all pass.
- [ ] **Step 3: Check the baseline.** `python3 -I verify/complexity/cli.py check --full`. Expected: `complexity: PASS`.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.

### Task 5 (tasks.md 3.2): Emulator, phone and Chrome on Windows

Load the `homepc` skill first and run `homepc ensure`. Use one phone that no other task holds, the NE2215 or the OnePlus 6T. The computer, the phones and the native host's registry entry are shared with other tasks: check that nobody uses them before you change one. When the phone or the computer cannot be reached, ask the owner as `task-run`'s Park says; never report the run as done. Build output is large, so keep it out of `/tmp`.

- [ ] **Step 1: Run the JNI tests on the emulator.** `homepc emulator start` prints its serial. The script installs `me.nagaev.veles.debug`, and the phones hold that package with a signer whose key is not on this machine, so never run it on a phone. If the emulator already has the package with another certificate, start another AVD, or ask when there is none; remove or clear nothing. Then run `VELES_RUN_EXPIRY=true bash rust/scripts/test-jni-conformance.sh <emulator-serial>`. It takes at least five minutes. Expected: exit 0 and `OK (` in `build/rust/jni-conformance.txt`: every frozen vector through JNI, wrong code, replay, invalid points and the expiry on Android's own clock.
- [ ] **Step 2: Prepare** the phone and Chrome as Task 20, Steps 1 and 2, of `openspec/changes/archive/2026-12-25-otp-17-chrome-connector-ux/plan.md` says, with this commit's development build and one phone. The phone setup itself is in Task 10, Steps 1 and 2, of `openspec/changes/archive/2026-12-23-otp-13-memory-buffer-delivery-policies/plan.md`; the Chrome setup is in `docs/otp-12-gate-b-runbook.md` "Common commands" and `docs/otp-10-physical-runs.md`. The phone app is the fixture package `me.nagaev.veles.otp23`; it and the extension are both built from this commit. Compare certificates before an install; on a signer mismatch stop and ask. Never clear app data. Never write a pairing code, OTP, key or installation id into a record.
- [ ] **Step 3: Run the scenarios**, the phone unlocked and its display on:

| Scenario | Expected | Split code it runs |
|---|---|---|
| Pair with a wrong code | `Pairing did not work …`, nothing added on either side | a failed confirm destroys the execution |
| Submit the digits, cancel while the page still says that it is pairing, then pair again | the first adds nothing, the second can start | close and a new handle, when the cancel comes after the page's `start` command |
| Pair with the right code | the same fingerprint on both sides; the phone connects | start, exchange, confirm and finish in both roles |
| Post a test notification with a new six-digit code | the page shows the code | the key from finish works in the enrollment that follows |
| Remove the phone, then pair again with a new code | paired and connected again | a second full execution in the same processes |

The cancel may come too early or too late to reach the close command. Opcode 5 is covered by the unit, WASM and JNI tests; say in the record what the run reached.

- [ ] **Step 4: Read** the app's log on the phone and the page's console and diagnostics. Expected: no crash, no uncaught exception and no `protocol_violation`. When a result differs, repeat it with a build of the base commit before you call it a fault of this change.
- [ ] **Step 5: Restore** the phone's settings and listener access, remove a test pairing that is left on either side, stop sharing and run `homepc session end`. Write the commit, emulator, phone, Android, Windows and Chrome versions and each result to `device-run.md` in this change folder, and commit it: `docs(rust): record the crypto core complexity device run`.

## Pull request

The title is `refactor(rust): pay down the crypto core complexity`. The body holds `Closes raidenyn/veles-android#223`, the scores before and after, the device run and the entries under "Decided without you" in `brainstorm.md`.
