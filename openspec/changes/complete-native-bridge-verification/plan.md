Planning: detailed

# Complete the native bridge verification: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each of the 28 acceptance rows and each item of issue #125 a proven result or an owner's exception.

**Architecture:** Finish the existing Python case driver, add one Rust relay and small platform helpers, then run the cases on one frozen commit on both home computers.

**Tech Stack:** Python 3 standard library with `unittest`; Rust 1.98 standard library; Kotlin with JUnit and instrumentation; PowerShell 5; GitHub Actions.

**Spec:** `design.md` (D1 to D15) and `specs/` in this folder. Read the named design section before each task: it holds the rules and reasons that this plan does not repeat.

## Global Constraints

- No wire, permission or stored-form change. No new dependency, no kernel driver, no ProcMon.
- No case gets weaker. A missing measurement is `BLOCKED`. No old result or evidence file is changed.
- Unit tests never sleep and never read the wall clock: pass `clock` and `sleep`.
- New functions score at most 15. Before a change run `python3 -I verify/complexity/cli.py show <files>`; after an improvement `update`. At or near the limit: `parse_fixture` 15, `send_rejected_sizes` 15, `execute_case` 14, `main` of the driver 14, `restore` 14, `check_adjudication` 14, `check_transfers` 13, `validate_launch` 12. Split before you add to them.
- macOS: never ad-hoc sign, never reset a permission, never start a Bluetooth path from a terminal or SSH, only `VelesOtpDebug.app`. Read `.agents/rules/native-bridge-test-app-tcc.md`.
- Phones: never uninstall, never clear data, never `adb kill-server`, `start-server` or `tcpip`. Same signing key as the installed fixture; else stop and ask.
- No code, key, installation id, address, label, account name, serial number or raw handle in a committed file. Whole-computer logs stay private.
- Skill, rule and configuration files name no issue number.
- Commits: `type(scope): description` by `.agents/hooked-rules/repo-commit-types.md`, with the co-author line. Read the `AGENTS.md` of each folder before its first change.

Short paths: `S/` = `native-bridge/host/scripts/`, `A/` = `native-bridge/host/acceptance/`, `K/` = `android/app/src/`.

Tests:
- One Python file: `cd native-bridge/host/scripts && python3 -m unittest <module> -v`. All: `python3 -m unittest discover -s native-bridge/host/scripts -p 'test_*.py'`.
- Host: `cd native-bridge/host && cargo test --locked <name>`; the Gradle tasks are `./gradlew bridgeHostFormat bridgeHostLint bridgeHostTest`.
- Android: `cd android && ./gradlew testDebugUnitTest --tests 'me.nagaev.veles.sharing.<Class>'`.

## Review Focus

1. **The bridge ends between two live checks.** The case is `BLOCKED`, not "no endpoint". Test in Task 11.
2. **The Windows log wraps while a case runs, or the SSH link of the monitor breaks.** The case is `BLOCKED` and the settings are restored by the next start or by `restore`. Tests in Task 9.
3. **Chrome kills the relay before the bridge has ended.** The log has no end, the tap blocks, and no bridge process stays. Tests in Tasks 6 and 7.
4. **A phone changes its address in the middle of a case.** The peer that was bound by bytes counts, no other one. Test in Task 7.
5. **A handle or a phone address inside a nested event, an error text or a dictionary key.** The redactor replaces it. Test in Task 4.

## Order

Tasks 1 to 5 are the base. Task 6 is independent. 7 needs 4, 5 and 6. 8 needs 7. 9, 10 and 11 need 2 and 4. 12 needs 7. 13 needs 7 to 12. 14 needs 13. 15 is last of the code. After every task the branch builds and its tests pass: until Task 13 the new actions exist, but the case list does not use them. From Task 16 on the work needs the devices and goes in order.

---

### Task 1: Launch check (tasks.md 1.1)

**Files:** Modify `native-bridge/host/src/host.rs`, `native-bridge/host/tests/process.rs`, `native-bridge/host/README.md` (launch section near line 182).

**Interfaces, produces:** `pub fn validate_launch_for(args: &[String], parent_window_allowed: bool) -> Result<Launch, LaunchRefusal>`; `validate_launch(args)` keeps its form.

- [ ] **Step 1: Failing tests.** In `host.rs`: `parent_window_is_refused_where_it_does_not_exist` (allowed origin plus `--parent-window=123`, `false` → `Err(LaunchRefusal::Arguments)`), `parent_window_is_accepted_on_windows` (`true` → `Some(123)`; empty, repeated, non-numeric → `Arguments`). In `process.rs` split `parent_window_argument_accepted_and_malformed_refused`: `#[cfg(windows)]` as today; `#[cfg(not(windows))]` the well-formed argument gives exit code `EXIT_REJECTED`, empty output and `diagnostic_line("launch_arguments")`. The malformed list stays on all platforms.
- [ ] **Step 2: Run** `cargo test --locked parent_window`. Expected: does not compile.
- [ ] **Step 3: Implement.** Move the body to `validate_launch_for`. The branch reads `if let Some(handle) = arg.strip_prefix(PARENT_WINDOW_PREFIX).filter(|_| parent_window_allowed)`; a refused one falls into the `starts_with("--")` branch.
- [ ] **Step 4: Run** `./gradlew bridgeHostFormat bridgeHostLint bridgeHostTest`. Expected: PASS. Check `host_test_driver.rs` for tests that pass the argument on Linux.
- [ ] **Step 5: Commit** `fix(native-host): refuse the Windows parent window argument on other platforms`.

### Task 2: Complete evidence files (tasks.md 1.2)

**Files:** Create `S/accdrv/files.py`, `S/test_files.py`. Modify `S/accdrv/registration.py`, `S/accdrv/recorder.py`, `S/accdrv/lifecycle.py`, `S/accdrv/anchor.py` (its writer, if it uses `os.write`), `S/test_driver.py`.

**Interfaces, produces:** `files.write_new(path, data: bytes, *, os_write=os.write) -> str` (hash of the bytes read back); raises `FileExistsError`, or `Blocked` for a difference or a write of 0 bytes. `ProfileManifestRegistration.read_back(profile) -> bytes`, `WindowsRegistration.read_back() -> bytes`.

- [ ] **Step 1: Failing tests.** `test_files.py`: a writer that stores 1, then 7 bytes at a time gives the whole file; one that returns 0 → `Blocked`; an existing file is untouched; a link at the path is refused; data with `\n`, `\r\n` and `\x1a` is stored byte for byte; a file changed between write and read-back → `Blocked` (test hook between both). `test_driver.py`: `the_recorded_manifest_is_the_file_that_chrome_reads` for both platforms, and `a_changed_manifest_blocks_before_connect_native`, where the fake registry points to a file with `\r\n`.
- [ ] **Step 2: Run** both modules. Expected: FAIL.
- [ ] **Step 3: Implement** by design D2. On Windows the capture `test-manifest` is made in `_register`; on macOS in `launch_chrome_disposable`, after `place`. Both set `rec.fields["test_manifest"]` from the bytes that were read. `finalize` writes `SHA256SUMS` and `run.json` by `write_new`.
- [ ] **Step 4: Run** all script tests. Expected: only the two anchor tests fail.
- [ ] **Step 5: Commit** `fix(native-host): write acceptance evidence completely and read it back`.

### Task 3: The anchor and links (tasks.md 1.3)

**Files:** Modify `S/validate-evidence.py` (`source_tree_sha256`), `S/accdrv/anchor.py` (`_anchored_file_sha256`, `_source_manifest`, `_walkable_dirs`, `_checkout_file_sha256`, `walk_checkout`, `emit_anchor`, `verify_anchor`), `S/test_evidence.py`, `S/test_anchor.py`.

**Interfaces, produces:** `link_target_problem(rel, text, anchored: set[str]) -> str | None` in `validate-evidence.py`, used by both. The anchor document has `links: dict[str, str]`.

- [ ] **Step 1: Failing tests** in a temporary repository: a link to a tracked folder and one to a tracked file give an anchor; another link text gives another hash; an absolute link, `../outside`, a link to an ignored file, a chain that leaves the repository and an untracked link are refused with their path; a copy where the link is a regular file with the same text verifies when `links` lists it, and fails when its bytes differ; a folder in place of the link fails. Existing tests that expect every link to be refused change to the refused kinds only.
- [ ] **Step 2: Run** `test_evidence` and `test_anchor`. Expected: the new tests fail, and the two known ones.
- [ ] **Step 3: Implement** by design D3. The walk of a copy does not follow a link.
- [ ] **Step 4: Run** all script tests. Expected: PASS, also `test_real_repo_anchor_is_computable_and_sees_untracked_evaluator_files` and `test_unsupported_host_platform_writes_blocked_record_that_validates_as_blocked`.
- [ ] **Step 5: Commit** `fix(native-host): anchor a source tree that holds links`.

### Task 4: No private data in a record (tasks.md 1.4)

**Files:** Create `S/accdrv/redact.py`, `S/test_redact.py`. Modify `S/accdrv/recorder.py`, `S/accdrv/runner.py` (`os_fields`, `_identify`, `anchor_fields`, work root), `S/accdrv/probes.py`, `S/accdrv/macid.py`, `S/accdrv/rig.py` (label hash, connection in fields), `S/lifecycle-driver.py`.

**Interfaces, produces:** `Redactor(key: bytes)` with `structure(value) -> value`, `identity(domain: str, raw: str) -> str` (64 hex), `path(text) -> str`. `Recorder(out, case, clock, redactor)`. Driver options `--work-root DIR`, `--operator ROLE` (default `agent-operator`).

- [ ] **Step 1: Failing tests.** An event with nested `connection_handle`, a list with the same handle as a plain string, a dictionary with the handle as key, an error text that holds it, `platform_hint` and `label`: none of the raw strings is in the written file, equal handles have equal aliases, and other values are unchanged. The key is in no file. A whole fake case (reuse the fakes of `test_rig.py`) with known serial, label, hint, login name and certificate name: a search of all files of the run folder finds none of them, also as Base64. A work root below the home folder is refused. Bytes data is written as given (`stdout.bin` is never passed to `capture`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** by design D2 "Private data". The validator still needs 64 hex characters for `adapter.id_sha256` and `account.id_sha256` and a non-empty `identity`: keep these forms. The check against `APPROVED_AUTHORITY` stays before the redaction.
- [ ] **Step 4: Run** all script tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(native-host): keep private values out of acceptance records`.

### Task 5: Phone fixture (tasks.md 2.1, 2.2)

**Files:** Modify `K/main/java/me/nagaev/veles/sharing/SyntheticTransportFixture.kt`, `SharingGattServer.kt` (one debug-only call in `onConnectionStateChange`), `K/androidTest/java/me/nagaev/veles/sharing/SharingInteropPhysicalTest.kt`, `K/test/java/me/nagaev/veles/sharing/TransportTelemetryTest.kt`, `TransportTelemetryJsonTest.kt`; `S/accdrv/rig.py` (`parse_fixture`).

**Interfaces, produces:** in the live file `"transport": [{"peer", "mtu": int|null, "connects", "disconnects", "link_ends": [ms], "inbound_total", "inbound_dropped", "truncated"}]`, `"sampled_ms"` and `"peers_dropped"`; the command file `{"run_id", "nonce", "cmd": "inject_duplicate_connected"|"drop_links"}` and the `ack` `{"run_id", "nonce", "cmd", "epoch_ms", "peers"}`; the test method `holdUnrelatedAdvertiser` with the UUID `8e40ffff-8f3c-4d1a-b64a-8e3c9b0d2a51` and the files `otp23-unrelated-ready` and `otp23-stop`.

- [ ] **Step 1: Failing unit tests.** `live` for two peers with different MTU; no MTU gives `null`; 5,000 arrived writes give `inbound_total` 5000 and `truncated` true; the JSON holds no address and no bytes; a server's own disconnect without Android's callback gives no `link_ends` entry, the callback gives one. An oversized value counts once: find the call order in `SharingGattServer` (`reportFragmentReceived`, `postMalformed`) and count the arrival in one place.
- [ ] **Step 2: Run** both classes. Expected: FAIL.
- [ ] **Step 3: Implement** by design D5. New release code is not allowed: everything stays behind `BuildConfig.DEBUG` or in `androidTest`. `parse_fixture` is at 15: move the checks of records, states and transport into three functions first, then add `transport` (missing in an old file → `None`).
- [ ] **Step 4: Instrumentation.** `sample()` adds `transport`; `handleCommand` gets a `when` with `drop_links`, which calls the server's own `disconnect(id)` for each device on the main thread and writes the `ack` with the time taken just before it. Compile with `./gradlew assembleDebugAndroidTest`.
- [ ] **Step 5: Run** the unit tests, `ktlintCheck`, `detekt` and `lintDebug` as `android/AGENTS.md` names them. Expected: PASS. The proof on a phone is Task 16.
- [ ] **Step 6: Commit** `test(android): show link capacity and arrived writes in the live fixture file`.

### Task 6: The relay (tasks.md 3.1)

**Files:** Create `A/pipe-relay/relay.rs`, `A/pipe-relay/README.md`, `S/test_relay.py`. Modify `verify/check-remote-code.mjs` or the component map only if their checks name the new folder.

**Interfaces, produces:** `relay.conf`: line 1 the path of the bridge, line 2 the log folder, which must exist. Each start makes `start-<n>` in it, with `create_dir`, so two starts never share one; below, the files are in that subfolder. `events.jsonl`, one object per line: `kind` of `start` (`child_pid`), `out` (`bytes`, `total`), `in_eof`, `out_eof`, `chrome_gone`, `exit` (`code` or `signal`), each with `wall_ms` and `mono_us`. `stdout.bin`. Exit code of the relay: that of the bridge; 70 when it could not start it.

- [ ] **Step 1: Failing tests** (`rustc` from the pinned toolchain builds the relay into a temporary folder; skip with a named reason only where `rustc` is missing, and CI has it). With the feature-gated `host-test-driver` as the child: `hello` and end of input → the same output bytes as without the relay, exit 0, events in the order `start`, `out`, `in_eof`, `out_eof`, `exit`; a cut frame → exit 2; 1 MB in both directions is unchanged; closing the reader of the relay's output → `chrome_gone`, and `out_eof` and `exit` still come; a missing bridge → 70 and no child; two starts → two subfolders, the first unchanged. Killing the relay → the child ends by itself, because its input is closed.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** by design D7: two threads, `File` with one `write_all` for each event line, no buffering. The macOS part declares `posix_spawn`, its file actions and `responsibility_spawnattrs_setdisclaim` in an `extern "C"` block; close-on-exec for every other descriptor by `POSIX_SPAWN_CLOEXEC_DEFAULT`. A symbol that does not resolve is found by `dlsym`, and the relay ends with 70.
- [ ] **Step 4: Run.** Expected: PASS. `rustc --edition 2024 -D warnings` has no warning, also for the target of each computer in Task 16.
- [ ] **Step 5: Commit** `test(native-host): add a recording relay for the last output of the bridge`.

### Task 7: Wiring, pipe tap and verdicts (tasks.md 3.2, 3.3)

**Files:** Create `S/accdrv/wiring.py`, `S/accdrv/relay.py`, `S/test_wiring.py`. Modify `S/accdrv/rig.py`, `S/accdrv/runner.py`, `S/accdrv/lifecycle.py`, `S/accdrv/registration.py`, `S/accdrv/anchor.py`, `S/lifecycle-driver.py`, `S/validate-evidence.py`, `S/test_rig.py`, `S/test_driver.py`, `S/test_evidence.py`.

**Interfaces, produces:**
- `RigSetup.load(path) -> RigSetup`: unknown and missing keys are refused; a file that others can read is refused on POSIX. `RigSetup.build(family, run) -> dict` with `rig`, `pipe_tap`, `windows_census`, `write_monitor`, `adapter`, passed as keywords to `execute_case`.
- Driver options `--rig-config FILE`, `--launch chrome-direct|relay`, `--baseline-only` (its comparison comes in Task 10).
- `RelayTap(log_dir)` with `last_json()`, `stdout_closed()`, `exit_code()`.
- `run.json`: `launch: {"kind", "relay_path", "relay_sha256"}`. Anchor: `relay_sha256`. Declared status `MEASURED`. Verdict `PARTIAL`, exit code 5.
- `rig.capacity_probe(slot, conn)`, `rig.gatt_write_probe(slot)`, `rig.link_failer(slot) -> ack epoch ms`, `rig.unrelated_advertiser(devices) -> bool`.

- [ ] **Step 1: Failing tests for the tap** with stored log folders: a good one; two starts → the one whose `child_pid` ran at the trigger; no such start → `Blocked`; output that ends inside a frame → `Blocked` with the number of rest bytes; no `out_eof`; no `exit`; a frame with `record_base64` → only its length is recorded.
- [ ] **Step 2: Failing tests for the rig** with the existing fake world: capacity comes from the peer that was bound by bytes, also when a second peer appears; no MTU → `Blocked`; the write counter of rejected sizes is 0 and the control size raises it; the same with a counter that rises, also when it rises only in the next sample → failure; no sample late enough → `Blocked`; `peers_dropped` above 0 → `Blocked`; after `drop_links` A's peer is gone from `states` but `link_ends` is empty → not released; `drop_links` writes exactly one command file and waits for its `ack`; `SafeAdb` still refuses every write. Scan control: phone B advertises the other service, the bridge finds it with the other UUID, then the scan for the Veles UUID shows one device and not B's; no find in the first scan → `Blocked`.
- [ ] **Step 3: Failing tests for launch and verdict:** a `chrome-direct` run of an abrupt case records both unobservable actions as `not_observable`, goes on to the exit and the release, and validates as `PARTIAL`; any further defect gives `BLOCKED` or `FAIL`; a relay run validates as `PASS` only when the manifest names the relay, the anchor holds its hash and the case has `pipe_tap`; a relay in the ready case is refused; the table of design D7 row by row, with each wrong adjudication verdict; the driver's exit code of `MEASURED` is 0; `not_observable` in another case is a defect. Use a copy of the case list with the new field; the real list changes in Task 13.
  A complete run is written as `MEASURED`; with any blocker it stays `BLOCKED`; a `MEASURED` record with a missing observation does not validate; one without an adjudication gives `BLOCKED` with `adjudication_missing` only; the driver has no way to write `PASS`.
- [ ] **Step 4: Implement.** `execute_case` and `main` are at 14: move the choice of dependencies into `wiring.py`. `_verdict` decides `PARTIAL`. `check_test_manifest` compares the manifest path with the launched file: the relay or the bridge.
- [ ] **Step 5: Run** all script tests. Expected: PASS.
- [ ] **Step 6: Commit** `feat(native-host): run acceptance cases with real phones and a pipe tap`.

### Task 8: Pending requests (tasks.md 3.4)

**Files:** Modify `A/driver-extension/connector.js`, `S/accdrv/rig.py`, `S/accdrv/lifecycle.py` (`shutdown_request`), `S/test_rig.py`, `S/test_driver.py`.

**Interfaces, produces:** in the page `velesAcceptance.sendsThenShutdown(handle, sizes) -> {pending: [ids], reply}` and `startFeed(handle, size, open)`, `stopFeed() -> [{request_id, posted_ms, ended_ms, type, code, stage, synthesized}]`.

- [ ] **Step 1: Failing tests.** Shutdown: both ids and the shutdown id are pending in the same step; both get `internal/shutdown` before `shutdown_complete` → proven; one finished with `sent` before → the other one counts; both finished → `Blocked`. Feed: a request posted 200 ms before the `ack` and ended 150 ms after it, with an uncertainty of 20 ms, is the armed one; margins inside the uncertainty → `Blocked`; `send_failed/link_lost` passes, another code fails; a synthesized end is no proof; the feed never sends a refused record again.
- [ ] **Step 2: Implement** by design D6; keep `_arm` for nothing: remove it when no caller is left. The page code is tested with Node's `vm` module if the present tests do so, else by the fake Chrome of `test_driver.py`.
- [ ] **Step 3: Run** all script tests. Expected: PASS. **Commit** `test(native-host): prove that a request was pending at the trigger`.

### Task 9: Windows monitor (tasks.md 3.5)

**Files:** Create `S/accdrv/winaudit.py`, `S/test_winaudit.py`.

**Interfaces, produces:** command line `python -I -B winaudit.py serve --exchange DIR --image PATH --allow DIR` (`DIR` is the `runs` folder) and `python -I -B winaudit.py restore --exchange DIR`; it sets `sys.dont_write_bytecode` before it imports a sibling, and a test checks that no `__pycache__` appears. Files: `armed.json`, `request-<n>.json` `{from_ms, to_ms}`, `answer-<n>.json` `{written: [...], written_allowed: [...], requested_not_written: [...], unresolved: [...], loss: null|str, controls: {...}}`, `stop`, `restored.json`. `parse_event(xml) -> AuditEvent`, `judge(events, allowed, resolve) -> Answer`. Driver side: `AuditClient(DIR)` with `wait_armed()`, `observe(from_ms, to_ms)`.

- [ ] **Step 1: Failing tests** with synthetic event XML in the form of the real ones (take the shape from a private export of Task 16's rehearsal or from Microsoft's published fields; no private path in a test): 4663 with `0x2`, `0x4`, `0x10000`; 4657; 4656 with write rights on a key written in the window, before it, and gone; another image with the same process id; paths that differ only in case; three steps where the log wraps after each read → no loss, and the first control group is judged from the store; a step whose oldest record number is above the last noted number plus 1 → loss; a path below the allowed folder, and one that only starts like it; event 1101 and 4612; a missing control kind; a left-over saved state; an error in the middle → the restore commands still run, in their order; a failed read-back keeps the saved state and says so.
- [ ] **Step 2: Implement** by design D8. All commands go through one injected `run(argv)`. The tool refuses without elevation and on other systems.
- [ ] **Step 3: Run.** Expected: PASS. **Commit** `test(native-host): observe writes of the bridge from the Windows audit log`.

### Task 10: macOS comparison (tasks.md 3.6)

**Files:** Create `S/accdrv/macdiff.py`, `S/test_macdiff.py`. Modify `S/accdrv/chrome.py` (`TMPDIR`), `S/accdrv/lifecycle.py`, `S/accdrv/observers.py`, `S/validate-evidence.py`, `S/test_evidence.py`.

**Interfaces, produces:** `snapshot(places, run) -> Snapshot`, `compare(before, after, own_paths, baseline_names) -> Difference` with `left`, `places`, `unreadable`, `excused`. `load_baseline(path, commit, platform)` refuses a result of another commit or platform. Observation result `none_left_in_compared_places`. Validator defect `method_not_authorized`.

- [ ] **Step 1: Failing tests:** a new file, a changed one, a removed one, a new link and a changed mode in an own place; a name that the control run left too does not count; a foreign new file in a shared place is `unattributed` and no violation; an entry with the bundle identifier in a shared place, and a foreign one that does not count; an unreadable folder → `Blocked`; a control file that is not found → `Blocked`; the disposable profile does not count; Chrome's environment has the run's `TMPDIR`; `org.chromium.AbC123` in the control run excuses `org.chromium.XyZ789` and is listed; the radio app's registration from before the first snapshot does not count, a changed one does; `--baseline-only` starts no bridge and needs no anchor; a baseline of another commit or platform is refused; another registration of the bundle in the `lsregister` text; the validator accepts the word only with `observation_methods` for this observation and only on macOS.
- [ ] **Step 2: Implement** by design D9. Do not follow links. A folder with more than 200,000 entries is `Blocked`, not cut.
- [ ] **Step 3: Run.** Expected: PASS. **Commit** `test(native-host): compare files and registrations around a macOS run`.

### Task 11: Windows, endpoints, wrapper (tasks.md 3.7)

**Files:** Create `S/accdrv/census.py`, `S/test_census.py`. Modify `S/accdrv/observers.py`, `S/accdrv/lifecycle.py`, `S/test_driver.py`.

**Interfaces, produces:** `census(family, pids, run) -> {pid: {"top_visible": [...], "top_hidden": [...], "message_only": [...]}}` with class name and size, never a title. Actions `observe_live_hygiene`, `reopen_and_refuse_old_handles`. `st["live_hygiene"]`. `rec.fields["wrapper_exception"] = {"scope", "used", "visible", "capture_ref"}`.

- [ ] **Step 1: Failing tests:** the control window is missing → `Blocked`; a visible window of the bridge → violation; the wrapper's hidden window → `used: true, visible: false`; a relay between them is not the wrapper; a visible one → failure; no process between → `used: false`; the bridge ends between the two live checks → `Blocked`; `observe_hygiene` after the end uses the live values and calls no query for the process; without live values it is `Blocked`; the endpoint control socket is not found → `Blocked`; a new socket in the second check → violation. `reopen_and_refuse_old_handles`: old handles refused, new ones differ → ok; an old handle that works → failure.
- [ ] **Step 2: Implement** by design D10. The `ctypes` calls sit in one small class with a fake for the tests.
- [ ] **Step 3: Run.** Expected: PASS. **Commit** `test(native-host): check windows and endpoints while the bridge lives`.

### Task 12: Conditions and native codes (tasks.md 3.8)

**Files:** Create `S/accdrv/conditions.py`, `A/windows/radio.ps1`, `A/windows/service-holder.ps1`, `A/windows/vector-helper.ps1`, `A/macos/radio.c`, `S/test_conditions.py`. Modify `S/accdrv/rig.py`, `S/validate-evidence.py`, `S/test_rig.py`.

**Interfaces, produces:** `Conditions(family, run, clock, sleep)` with `apply(name)`, `restore(name)`, `verify_restored(name) -> bool`, `native_code(name) -> dict`. The callback in `run.json`: `native_code` (string), `native_code_source: {"value", "name", "source", "read_at", "read_beside_the_bridge": true}`. `adjudication.json` may have `statements: {"not_reinterpreting_historical_accessdenied": {"result": "pass", "reason"}}`.

- [ ] **Step 1: Failing tests:** apply, read, restore, read back; an apply that does not take effect → restored and `Blocked`; an error during the case → the clean-up restores; two different native reads → `Blocked`; `adapter_absent` and, on macOS, `synthetic_service_denial` → refused with "owner exception"; radio off with a running scan and a link: both end by the bridge's own events, else failure; the holder runs in two processes, find and hold; one that does not report `HELD` → `Blocked`; the macOS radio program is started only by `open -n -W` with the approved app, a result file that does not come in 15 s → `Blocked`; the hint of phone A is in no file of the run; the validator takes the statement only for the one control and only from `adjudication.json`; a native code without a source is a defect.
- [ ] **Step 2: Implement** by design D11. `check_adjudication` is at 14: split it first.
- [ ] **Step 3: Run.** Expected: PASS. **Commit** `test(native-host): switch the radio and hold the service in acceptance cases`.

### Task 13: The case list (tasks.md 3.9)

**Files:** Modify `A/cases.json`, `S/test_evidence.py`, `S/test_driver.py`, `S/test_rig.py`, `S/accdrv/lifecycle.py` (`CHROME` table), `S/lifecycle-driver.py` (`GAPS`, doc text). Create `S/fixtures/cases-before.json` (the present file).

- [ ] **Step 1: Failing test** `no_case_lost_anything`: for each case the lists of actions (in order), controls, observations, sizes, callbacks, exit codes and pending rules of the old file are contained in the new one; a changed number may only be `min_links` 0 → 1 of the radio case; `active_scans` only false → true there. A second test: each Chrome case has `observe_live_hygiene` before its trigger and `observe_hygiene` as its last observation, the port-disconnect case has `record_pending_disposition`, `reopen_and_refuse_old_handles`, `observe_hygiene` in this order, and each action has a handler.
- [ ] **Step 2: Change the list** by design D12, with the owner's words of 2026-12-27 in `observation_methods`.
- [ ] **Step 3: Run** all script tests with a fake world for every case: each one ends as `MEASURED`, or for the two platform exceptions as refused. Expected: PASS. **Commit** `test(native-host): run the hygiene checks that the acceptance cases ask for`.

### Task 14: The matrix check (tasks.md 4.1, 1.5)

**Files:** Modify `S/physical-matrix.py`, `A/matrix.json`, `S/test_evidence.py`, `.github/workflows/check-native-host.yml`, `S/test_build_contract.py` if it pins that workflow line. Create `S/fixtures/good-run/` (a synthetic, clearly labelled run for the tests).

**Interfaces, produces:** rows as design D13 says; `check_matrix(cases, matrix, evidence_root, final=False) -> list[str]`; options `--check-matrix [--final]`.

- [ ] **Step 1: Failing tests:** each status with and without its proof; a changed evidence file; a relay run without the direct one and the other way round; a run of another case; a synthetic run in the real matrix (marker `synthetic: true` is refused there); a macOS row without the limit in `not_shown`; an exception without words, date or place; `ACCEPTED` with an open row, without words, without a date; `OPEN` with all rows proven passes; `--final` with changed bridge sources fails, and without `--final` passes.
- [ ] **Step 2: Implement.** Remove `DRIVERS`, `execute` and the writer of blocked records from `physical-matrix.py` when `lifecycle-driver.py` covers them; keep `--list`. `matrix.json` keeps all rows open, with a true reason, and gets the three exceptions with the owner's words.
- [ ] **Step 3: CI.** The job `build-contract` runs `python3 -m unittest discover -s native-bridge/host/scripts -p 'test_*.py'` and `python3 native-bridge/host/scripts/physical-matrix.py --check-matrix`. Rust is active there already. `.github/components.json`: add `docs/evidence/native-bridge-acceptance/` to the `ci-paths` of `native-host`, so that a change of evidence runs the check; run the component map's own tests.
- [ ] **Step 4: Run** both commands. Expected: PASS. **Commit** `ci(native-host): check the acceptance matrix and run all script tests`.

### Task 15: Documents (tasks.md 4.2)

**Files:** Modify `native-bridge/host/README.md`, `.github/workflows/publish-release.yml` (line 731), `docs.json`. Create `docs/native-bridge-acceptance.md` (runbook), `docs/dev/specs/native-bridge-acceptance.mdx`, `docs/dev/specs/native-host-launch.mdx`.

- [ ] **Step 1:** The runbook: preparation of both computers, private configuration (keys and their meaning, no values), start of the fixture on each phone, monitor, one command for each case, validation, clean-up after a crash. The release message says that acceptance is recorded in the matrix and is not decided by this run. Check a test that pins the old sentence.
- [ ] **Step 2:** Wrapper pages in the form of `docs/dev/specs/native-link-release.mdx`, with entries in `docs.json`. The site check reads `openspec/specs/`, which the archive step fills: when `check_site.py` needs the spec first, add the pages in the archive commit and say so in `tasks.md`.
- [ ] **Step 3: Run** `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: PASS. **Commit** `docs(native-host): describe how the acceptance cases are run`.

### Task 16: Trial on the devices (tasks.md 5.1)

- [ ] **Step 1: Before the devices.** Load the skill `homepc:homepc`. Look with `ListAgents` for other threads that use the devices and ask them first. `homepc ensure`, `homepc lease start 240`, `homepc --host mac status`, `homepc --host mac lease start`. Note the state to restore: radios, audit policy, global rules, Chrome processes, native host registrations, and on both phones the installed fixture, its signer and version, sharing and Bluetooth. A device that is away: ask as `task-run` says under "Park".
- [ ] **Step 2: Phones.** Build the fixture app and its test app with `config/android_keys/fixture-signing.gradle` from this worktree (copy key and script from a worktree that has them; both are git-ignored). Compare the signer with the installed one; equal → `adb install -r` both. Start `holdObservedPeripheral` on each phone; check `transport` with one link from the bridge, `drop_links`, and `holdUnrelatedAdvertiser` on phone B.
- [ ] **Step 3: PC.** Make the folders of design D14. Copy the repository as a `git bundle` and clone it twice, to `C:\veles-acceptance\src` and `\build`, with `-c core.symlinks=false -c core.autocrlf=false`; check that each path of `git ls-files -s` with mode 120000 is a regular file with exactly the link text. Then, only in `build`, build the bridge with `VELES_ALLOWED_ORIGINS` set to the output of `--print-origin`, and the relay; copy both to `bin`. Make a trial anchor in this worktree for the trial commit: the driver refuses a case without one. Start the driver through an interactive scheduled task without elevation. Trial: monitor with its controls and `restore`; ready case with stable Chrome. When Chrome refuses `Extensions.loadUnpacked` over the port, use the same call over `--remote-debugging-pipe`; when it refuses both, use Chrome for Testing and name it in the record. Then one relay run of the port-disconnect case.
- [ ] **Step 4: Mac.** Clone the same bundle twice below `/Users/Shared/veles-acceptance`, build bridge, relay and radio program in `build`, make the two apps (bridge, radio) with `S/macos-test-bundle.sh -b … -o <bin/…>` in the logged-in session, make a trial anchor, and compare its requirement with the recorded one; a difference or a locked keychain: stop and ask. `adb` on the Mac reaches the phones through a loopback tunnel. Trial: ready, scan, radio off and on, a relay run, macOS comparison, window check, `--baseline-only`, and who writes to the run's `TMPDIR`. A permission prompt is the owner's: ask.
- [ ] **Step 5: Restore** and read back. Fix what the trial finds, test first, in the task it belongs to. Trial records are not evidence; a failure that says something about the bridge is kept.

### Task 17: Review and frozen commit (tasks.md 5.2)

- [ ] **Step 1:** Review the branch as the apply procedure of the schema says. Fix and commit.
- [ ] **Step 2:** `node .agents/harness/verify-gate/cli.mjs run task-end`. Expected: PASS. Push. This commit is `<commit>`.
- [ ] **Step 3:** In this worktree, clean and at `<commit>`: bring both clones on both computers to this commit, empty `bin`, and build again: bridges, relays, radio program and the two apps. Build the fixture app and its test app from this commit too and install them with `adb install -r`. Write `products.json` outside the worktree. Run `--baseline-only` on the Mac. Check that `git status --porcelain` prints nothing, then make, also outside the worktree, one anchor for each platform with `lifecycle-driver.py --emit-anchor … --attest-built-from-tree`. Its hash goes to the driver over another way than the file: on the command line. Only when both anchors exist, copy the anchors, `products.json`, the baseline result and `cases.json` to `docs/evidence/native-bridge-acceptance/<commit>/`.

### Task 18: Windows runs (tasks.md 6.1 to 6.3)

- [ ] **Step 1:** Start the monitor over SSH, the fixtures on both phones, and check the clocks. A fixture run lasts at most 10 minutes: start it again for each case, with a new run id.
- [ ] **Step 2:** `direct-eof-clean`, `direct-eof-truncated`, `ready-hygiene`, `scanning-hygiene` (B advertises the other service), `transfer-boundaries` (once more without the monitor), `teardown-hygiene`.
- [ ] **Step 3:** `lifecycle-port-disconnect`, `lifecycle-tab-close`, `lifecycle-pipe-closure`: each `chrome-direct` and `relay`. `lifecycle-explicit-shutdown`, `per-phone-failure`.
- [ ] **Step 4:** `error-radio-off`, `error-service-denial`. After each: radio on, holder gone, a scan works.
- [ ] **Step 5:** After each case: copy the record here, validate it with the anchor of Task 17. Expected: a `MEASURED` record whose only defects are those of the table in design D7 before the adjudication. A `BLOCKED` record: name the cause, repair the setup, run again; keep the record. A `FAIL`: read the raw data. A defect of the bridge that fits this change: reproduce it with a test, fix it, and go back to Task 17. One that does not fit: file an issue by `docs/project-board.md`, keep the row `FAIL`, and ask the owner.
- [ ] **Step 6:** Stop and restore the monitor and read back; delete the registration, the scheduled tasks and `C:\veles-acceptance`, after the private raw data was copied to a private folder outside the repository. **Commit** `docs(evidence): native bridge acceptance on Windows`.

### Task 19: macOS runs (tasks.md 6.4 to 6.6)

- [ ] **Step 1:** Task 18 Steps 1 to 3 without the monitor; the write observations come from the comparison. The driver runs in the logged-in session. Take the permission log window of `.agents/rules/native-bridge-test-app-tcc.md` around the first case that scans, and compare as it says: the grant is reused, no prompt, no new grant.
- [ ] **Step 2:** `error-radio-off`. The other two error cases stay exceptions.
- [ ] **Step 3:** Task 18 Step 5 for each case. Remove the work folder and the bundle copy; the installed `VelesOtpDebug.app` and its permission stay. **Commit** `docs(evidence): native bridge acceptance on macOS`.

### Task 20: Ledger, adjudication, decision (tasks.md 7.1 to 7.3)

- [ ] **Step 1: Ledger** by design D15 from the text of issue #125, line by line. Old evidence is cited with its own scope: `docs/evidence/otp07-follow-up/`, `docs/evidence/otp-257-radio-off/`, `docs/evidence/otp-259-drop-in-setup/`. Queue isolation points to `tests/queues.rs` and the per-phone case. Lines of #89 and #103 are `LINKED`; #103 gets the short repeat on the signed, installed version.
- [ ] **Step 2: Old records.** Copy `lf485c919-direct-eof-cases-results.zip` from `C:\Users\<user>\veles-otp24-evidence` on the PC, check its hash `7d1334d170a5fb4ccfd81bd33b3ef8c5d284a188a8cc252d5f9688fc93d793c5`, review it for private data and publish the two records as design D15 says. Look once more on the Mac for the archive `a279242f…`; when it is found, do the same.
- [ ] **Step 3: Checks.** `SHA256SUMS`, `sha256sum -c`, and `python3 docs/checks/leak_scan.py` with a private list of serial numbers, addresses, login and phone names, handles of the relay logs and labels. No hit.
- [ ] **Step 4: Adjudication.** Start a new agent on the review model that ran no case. Give it the evidence folder, the anchors, `cases.json`, the ledger, the issue text and the design; the private raw data is readable for it, too. It validates each run again, compares phone data and clocks with each claim, writes `adjudication.json` for each run (bound to the hash of `run.json`, verdict `PASS`, `PARTIAL` or `FAIL` by the table of design D7, with the statement for the error cases) and `adjudication.md`. Where it does not confirm: run again or lower the result. Its text stays as it wrote it.
- [ ] **Step 5: Matrix.** Fill the rows from the validated runs; `physical-matrix.py --check-matrix --final` passes, the decision is `OPEN`. **Commit** `docs(evidence): ledger and adjudication of the native bridge acceptance`.
- [ ] **Step 6: The owner's decision.** Ask in the thread as `task-run` says: accept the matrix with its three exceptions, the limit of the macOS comparison, the lost old macOS records and each open row, each with what is not shown; or name what must be run again. Record words and date in `brainstorm.md` and `matrix.json`. Without an answer the pull request is not merged.
- [ ] **Step 7: Restore** the state of Task 16 Step 1 on all devices and read it back; end the leases and sessions after a check for other threads.
- [ ] **Step 8: Pull request.** Body: `Closes raidenyn/veles-android#125`, what ran on which device, the exceptions, and the calls of "Decided without you". After it exists, one comment on #103 with the ledger and what it must repeat. Update the two places in `docs/gate-c/matrix.json` only if its owner decision allows a later note; else leave them and link from the ledger.
