## Context

`native-bridge/host/scripts` holds a tested case driver (`lifecycle-driver.py`, `accdrv/`), a validator (`validate-evidence.py`) and a matrix check (`physical-matrix.py`). The case list is
`acceptance/cases.json`, the state `acceptance/matrix.json`. The driver has seams for what it cannot do itself, and the command line fills none of them. The two limits of the environment: the bridge
runs in the logged-in session of each computer, and the phones are attached to the PC, whose `adb` server the Mac can use.

Read `brainstorm.md` first: it holds the owner's decisions, the probes and the limits. This file says what they leave open.

## Goals / Non-Goals

**Goals:** a result with proof, or an owner's exception, for each of the 28 rows and each item of issue #125; tools whose missing measurement can never look like a pass.

**Non-Goals:** a signed or installed release candidate (#103), installer work (#89), changes of the wire contract, retries or pacing in the bridge, a kernel driver, repair of the ETW tools, a rerun of the
connector cases of #127.

## Decisions

### D1. Launch check

`validate_launch(args)` calls `validate_launch_for(args, parent_window_allowed)` with `cfg!(windows)`. Where it is not allowed, an argument with this prefix ends in the same branch as any other flag: `LaunchRefusal::Arguments`. Both values are unit-tested on
every platform; `tests/process.rs` tests the binary's own platform. Release binaries of macOS therefore refuse what Chrome never sends there.

### D2. Evidence files

New module `accdrv/files.py`:

- `write_new(path, data) -> sha256`: opens with `O_EXCL`, `O_NOFOLLOW` and `O_BINARY` where they exist, writes in a loop until all bytes are stored, treats a write of 0 bytes as an error, calls `fsync`, closes, reads the file back and compares. A difference raises `Blocked`.
- `registration.write_exclusive` and `Recorder.capture` use it. `finalize` uses it for `SHA256SUMS` and `run.json` too.

`Registration.read_back()` returns the bytes of the manifest that Chrome will read: on Windows the file that the registry value names, on macOS the file in the disposable profile. `_register` compares them with the intended bytes and records the bytes
that were read. On macOS the file is placed when Chrome starts, so there the comparison and the capture `test-manifest` belong to `launch_chrome_disposable`, before `connect_native`.

**Private data.** `Recorder` gets `Redactor(key)`. `capture` and `finalize` send structured data through it before writing:

- values of `connection_handle`, `device_handle`, `scan_handle` and strings equal to a handle that was seen under these keys become `connection-1`, `device-1` and so on, stable for the run;
- `platform_hint`, `label` and `hint` are replaced by `hmac:<first 16 hex>`;
- phone, adapter and account hashes, and the signing authority and team, are HMAC-SHA-256 with the run set's private key. `signing.identity` becomes `Apple Development (name withheld)`; the certificate hash stays, and the approved
  identity is still checked before that.

`operator` is a role name from the configuration (`agent-operator`), never the login name. All working folders live under a neutral root (`--work-root`): `C:\veles-acceptance` and `/Users/Shared/veles-acceptance`. The
driver refuses a root whose path holds the login name.

### D3. Symlinks in the anchor

A tracked symlink counts as a file whose bytes are its link text. Three places use one rule: `source_tree_sha256`, `accdrv/anchor.py` when it emits, and `walk_checkout` when it checks a copy. The rule: the text is relative, it stays inside the repository after normalization, and it names an
anchored file or a folder that holds one. Else `AnchorError`. On Windows the copy holds a regular file with the same bytes, so the hash is equal; the copy is made by `git clone` with `core.symlinks=false` and `core.autocrlf=false`, never by unpacking an archive. Untracked symlinks are refused as today. The anchor document gets `links: {path: text}`; a check on Windows takes a listed path as a regular file.

### D4. Configuration and wiring

`lifecycle-driver.py --rig-config FILE` reads one private JSON file, which is never published: phone serials by slot, fixture package, run id, expected APK and certificate hashes, the private key, paths of `adb` and `apksigner`, the audit exchange folder, the relay path, on macOS the radio app and the baseline result. `accdrv/wiring.py` builds from it the rig, the probes, the conditions, the
pipe tap and the monitors, and passes them to `execute_case`. Without the file the driver behaves as today: phone cases are `BLOCKED`. `GAPS` is reduced to what still holds.

`SafeAdb` keeps its read-only list. One separate class, `FixtureCommand`, may write exactly one file name of the fixture (`otp23-a01-command.json`) through `run-as`, with one allowed command, `drop_links`. The fixtures are started and stopped by the person or agent who runs the cases, as today, by their stop files.

### D5. Phone fixture (debug and test code only)

- `TransportTelemetryJson.live(snapshot)` gives one object for each peer: `peer`, `mtu`, `connects`, `disconnects`, `link_ends`, `inbound_total`, `inbound_dropped`, `truncated`. `inbound_total` counts each call for a characteristic write that arrived (`fragment_received`, or `fragment_rejected` when no `fragment_received` was made for it), from a counter that the event limit does not stop.
- `ObservedPeripheral.sample()` adds it as `transport` to the live file.
- `link_ends` for each peer: the time of each `onConnectionStateChange` of Android that reports the end of a link, taken in the callback itself. The server's own list (`states[].peers`) and `disconnects` also change when the server only asks for the end, so they are no proof here.
- The live file has `sampled_ms`, the phone's time of the sample.
- The fixture command `drop_links` ends every link of the phone by the server's own disconnect and writes an `ack` with the time. The fixture keeps running. For this trigger the release of A is a `link_ends` entry after the `ack`; without one within the bound the case fails.
- `holdUnrelatedAdvertiser` advertises a fixed other 128-bit UUID until the stop file, for the control of the scan case.

`capacity_probe(slot)` returns `{"kind": "att_mtu", "value": mtu}` of the bridge's own peer. No MTU in the file means `Blocked`; the value is never taken from CoreBluetooth. `gatt_write_probe(slot)` returns `inbound_total`. `truncated` does not matter for the counter, which has no limit; `peers_dropped` above 0 is `Blocked`. The counter is read before the request and again from the first sample whose `sampled_ms` is at least 2 s, plus the clock uncertainty, after the bridge's error answer; no such sample within the time limit is `Blocked`. The control for "no writes": in the same case an accepted record of 1 byte
raises the counter by at least 1.

### D6. Requests that are pending for sure

- **Shutdown:** the page posts two `send` requests of 4096 bytes and `shutdown` in one synchronous step, and returns the pending ids of that step. That is the proof that they were pending.
- **Failing link of phone A:** the link ends about a second after the phone takes the command over `adb` (trial, 2026-12-28), longer than the queued sends last. The page keeps four `send` requests open on A, as many as the host queues for one link, and replaces each delivered one until one fails. The armed request is one that the host answered with `send_failed` / `link_lost`, not earlier than the command, and that was posted before another send was answered `sent`: so the request was accepted and not finished when the host learned of the loss. A feed with a send that the host gave up (stage `timeout`, `write_timeout` or `setup_timeout`) proves nothing, since the host then ends the link itself. `sent` means that the fragments were handed to the radio, not that the phone got them. Both times are the page's; no phone clock is used. No such request means `Blocked`. The owner chose this rule over keeping "open at the phone's `ack` time" (2026-12-28), which no run can meet.

`pending_request_handling` in the cases does not change. The driver never sends again what failed.

### D7. Relay

`acceptance/pipe-relay/relay.rs`: one file, Rust standard library, built with the pinned `rustc` on the computer that uses it. It is no part of a product build. It reads `relay.conf` beside itself: the absolute path of the bridge and the log folder. Each start makes its own new subfolder `start-<n>`, because the port-disconnect case starts it twice.

- It starts the bridge with its own arguments, copies both directions unchanged, and passes on the end of its input by closing the bridge's input.
- It writes `events.jsonl`, each line at once: start with the child's process id, each block of output with its size, end of input, end of output, exit code, each with wall and monotonic time. It copies the output bytes to `stdout.bin`, which stays private.
- When Chrome no longer reads, it logs `chrome_gone` and still reads the bridge's output to its end.
- On macOS it starts the child with `posix_spawn` and `responsibility_spawnattrs_setdisclaim`, so that macOS asks for the bridge's own permission. When the call is missing, it ends with an error instead of starting the bridge.

`accdrv/relay.py` is the pipe tap. It reads the subfolder whose `child_pid` is the bridge that ran at the trigger: `last_json()` is the last complete frame, redacted, with the number of rest bytes (must be 0); `stdout_closed()` is the logged end; `exit_code()` the logged code. A log without an end is `Blocked`.

What a relay run does not show: Chrome's pipes at the bridge itself, and how the bridge behaves when its output cannot be written. The run without the relay covers the launch.

**Record and verdict.** `launch.kind` is `chrome_direct`, `relay` or `direct`. For `relay` the manifest names the relay, `launch.relay_sha256` and `launch.relay_path` are set, the anchor holds the relay's hash, and the bridge's path and hash stay in `binary`. The case field `pipe_tap: "relay_companion"` marks the
six rows with an abrupt end (port disconnect, tab close, pipe closure, on both platforms); the validator refuses a relay in any other case.
**Declared status.** Today a finished run is written as `BLOCKED`, and the validator checks nothing behind that word. The driver gets one more word, `MEASURED`: every action, observation and control was taken and no
blocker is left, except the adjudicator's statement of D11 and, in a `chrome_direct` run of the six rows, the two `not_observable` actions. The driver's exit code for it is 0. It still never writes `PASS`. The validator checks a `MEASURED` record completely; without an adjudication its verdict is `BLOCKED` with the defects `adjudication_missing` and, in the error cases, the missing statement. `run.json` is never changed after the run.

In a `chrome_direct` run of these cases `observe_last_json` and `observe_stdout_close` get the action result `not_observable`, and the case goes on. These two results are allowed nowhere else.

| Run | Before the adjudication | After it |
|---|---|---|
| complete | `BLOCKED`: `adjudication_missing` (and the statement) | `PASS`; `adjudication.json` says `PASS` |
| `chrome_direct` of the six rows | `BLOCKED`: `adjudication_missing` and `pipe_not_observable` | `PARTIAL`, exit code 5; `adjudication.json` says `PARTIAL` |

An adjudication `PASS` for a run that can only be `PARTIAL`, or `PARTIAL` for a complete one, is the defect `adjudication_not_pass`. A measured failure stays `FAIL`.

### D8. Windows monitor

`accdrv/winaudit.py` runs in its own elevated process over SSH, started with `python -I -B` so that it leaves no `__pycache__` in `src`; the driver runs without elevation in the logged-in session, so that Chrome and the bridge have normal rights. They exchange small JSON files in one folder.

1. **Arm.** Refuse when a saved state exists. Save the audit policy (`auditpol /backup`), check that no global audit rule exists (else `Blocked`: nothing foreign is replaced), switch on success auditing for File System, Registry and Handle Manipulation, set the global rules, and enlarge the Security log to 256 MB (a busy start of Chrome writes more than the usual 20 MB within a second, seen in the trial); the old size is saved, restored and read back with the policy. Write `armed.json` only after the controls passed; it names the session, the watched image and its hash, the allowed folder and the time, and every answer repeats the first four. Arming removes what an earlier session left in the folder. The driver refuses a monitor that watches another image or allows another folder than its own work root, that was armed after the run began, or an answer of another session.
2. **Controls.** A known child process creates, writes, renames and deletes a file, and creates a key, sets a value and deletes the key. Each kind except the creation of the key must appear with path and process. Windows records no event when a program creates a new key by its path (trial, 2026-12-27), and the owner accepted that gap ("Accept the gap"): the capture of the registry result names it in `not_seen`, each Windows case with that observation has `observation_methods` `audit_log_without_key_creation`, and the matrix row repeats the method in `not_shown`. They run at the start and again at the end.
3. **Observe.** Query by the image path of the bridge, not by a process id that can be used again: 4663, 4657 and 4656. The log wraps during a case, so the monitor reads it in steps. Every second it notes the newest record number, takes all wanted events (bridge, controls, 1101 and 4612) from the last noted number up to it, and stores them. Loss check of each step, after the read: the oldest record number in the log is at most the last noted number plus 1. A gap, or an event 1101 or 4612, is loss. The answer is made from the store, never from the log, and only after a step that began later than `to_ms`.
4. **Judge.** 4663 with a write right and 4657 are writes. A path below `runs` (D14) is allowed and listed as `written_allowed` in the answer and the capture; every other one is a violation, also one beside the bridge in `bin`. 4656 alone is a request: for a file or key it is resolved by the last write time of the object. Written in the window → violation. Not → listed as `requested_not_written`. Gone or not readable → `Blocked`.
5. **Restore**, in `finally`: remove the global rules, restore the policy, read both back, delete the saved state only then. `winaudit.py restore` does the same after a crash.

The published capture holds only the bridge's own events, with the profile folder's name replaced. The exported log stays private.

### D9. macOS comparison

`accdrv/macdiff.py` takes a snapshot before Chrome starts and after the observation: path, kind, size, modification and change time, inode. Two groups of places:

- **Own:** the folder of the app bundle, the bridge's working folder, and a temporary folder that Chrome, and through it the bridge, gets for this run by `TMPDIR`. Only the driver, Chrome and the bridge use them. Every difference counts, except in the disposable profile and for names that a control run without the bridge leaves too (`lifecycle-driver.py --baseline-only`: Chrome with the same extension, no native connect, once for each commit and platform; it needs no anchor, and its result names the commit and the platform; a result of another commit or platform is refused). Names are compared after a random ending is replaced by `*`; each excluded entry is listed in the capture. Chrome itself may use another temporary folder than `TMPDIR`; the trial records who writes there, and `not_shown` repeats it.
- **Shared:** the user's normal temporary folder, the top level of the home folder, and `~/Library` with `Preferences`, `Caches`, `Application Support`, `Containers`, `HTTPStorages`, `Logs`, `Saved Application State`, `WebKit`. Other programs write there all the time, so only entries count whose path names the bundle identifier or the executable. The number of other differences is recorded as `unattributed`; it does not block, and `not_shown` names it.

App registration: the entries of `lsregister -dump` that name the bundle identifier or the bridge's path, before and after. The radio app has the same identifier, so in the radio case it is opened once with `read` before the first snapshot; only entries that are new or changed after that count. Control: a file that the driver makes in each own place and a preference file with the bundle identifier in its name are found, then removed. A folder of a shared place that macOS refuses to the test (other programs' data) is listed in the capture as not compared (owner, 2026-12-27: "Skip and list them"). A place that cannot be read is `Blocked` when it is an own place or its path names the bundle identifier or the executable.

The result word is `none_left_in_compared_places`. In `cases.json` the two observations of the macOS Chrome cases get `observation_methods: {<name>: {"method": "before_after_comparison", "decision": "<date and owner's words>"}}`. The validator accepts the word only there, and the matrix row must have the text in `not_shown`.

### D10. Windows, endpoints, wrapper

- Windows: `EnumWindows` plus `FindWindowEx` below `HWND_MESSAGE` through `ctypes`, for the bridge's process and for the processes between it and Chrome. macOS: `CGWindowListCopyWindowInfo` through `osascript -l JavaScript`. Control: a window that the driver knows (Chrome's own, and on Windows also a hidden and a message-only window of a helper) is found by the same call.
- The launch wrapper on Windows is the process between Chrome and the bridge, if there is one. The relay is not a wrapper: its windows are recorded on their own, and the search goes on from the relay to Chrome. `wrapper_exception` records `used`, its windows and `visible: false`. A visible window is a failure.
- Endpoints use the present queries, with a listening socket of the driver as the control.
- A new action `observe_live_hygiene` takes windows and endpoints while the bridge lives, twice, 1 s apart. `observe_hygiene` takes them again when the bridge still lives, and adds the write observations. After the end of the bridge it uses the live values and never queries a dead process. In the port-disconnect case the live values are those of the first start; the write observations cover both starts.

### D11. Conditions and native codes

- **Radio off:** Windows by the radio API in `acceptance/windows/radio.ps1`, macOS by `acceptance/macos/radio.c`, a small program that calls `IOBluetoothPreferenceSetControllerPowerState` and the matching getter and writes the state to a file. It runs only inside the approved test app: `macos-test-bundle.sh -b <radio program> -o <own folder>` packs and signs it, and `open -n -W <app> --args off|on|read <result file>` starts it in the logged-in session. Outside the app macOS asks for a permission and the program hangs (`docs/evidence/otp-257-radio-off/`, `radio-switch-hung`). The case first starts a scan and connects phone A, then switches off: the scan and the link must end with the bridge's own events, and a fresh scan must give the classified error. `restore` switches on and reads the state back.
- **Service held (Windows):** phone A is connected once and disconnected; its `platform_hint` goes to `acceptance/windows/service-holder.ps1` (from `w10-exclusive-process-v4.ps1` and its `w10-vector-helper.ps1`). It runs twice: first it finds the identifier of the service, then a new process holds it. The hint is passed in a private file that is deleted afterwards. A connect must give the classified error. The holder ends after 180 s by itself.
- **Native code:** `native_code_source` returns `{"value", "name", "source", "read_at"}`: Windows `RadioState`, or the `GattOpenStatus` that a separate process gets for the held service; macOS the controller's power state, from the same program. It is read while the condition holds, before and after the bridge's error, and both must agree. The record says `read_beside_the_bridge: true`.
- **Control `not_reinterpreting_historical_accessdenied`:** a statement of the adjudicator. The driver leaves it open. The adjudicator writes it into `adjudication.json` under `statements`, and the validator takes it from there, for this one control only.

### D12. Cases

Only additions: `observe_live_hygiene` before the trigger and `observe_hygiene` as the last observation in every Chrome case that lists observations; `start_scan` and `connect_phone_A` before `radio_off`, with `min_links` 1 and `active_scans` true; `reopen_and_refuse_old_handles` in the port-disconnect case after `record_pending_disposition` and before the final `observe_hygiene` (a new `hello`, an old connection, device and scan handle are refused, a new connect
gives new handles); `pipe_tap` and `observation_methods` as above. A test compares the file with a stored copy of the previous one: no action, control, observation, size, code or limit is missing.

### D13. Matrix

A row has `status`, `reason` (for `BLOCKED`, `NOT RUN`, `FAIL`), and for `PASS`: `runs` (`path`, `launch`, `verdict`, `run_sha256`), `anchor`, `cases`, `adjudication`, `not_shown`. `EXCEPTION`: `owner_words`, `date`, `where`, `not_shown`. `FAIL` names its runs too. The top level has `frozen_commit`, `decision`, and `owner_decision` when it is not `OPEN`. A row that was run again at a later frozen commit (D14) names that `frozen_commit` itself; `--final` compares the sources with each commit named.

Evidence is in `docs/evidence/native-bridge-acceptance/<commit>/<platform>/<case>/<attempt>/`, with the anchor and the used `cases.json` in `<commit>/`. `--check-matrix` validates each named run with these two files again. It needs one `PASS` run, and for the six rows with an abrupt end one relay run with `PASS` and one direct run with `PARTIAL`.
`--check-matrix --final` also demands that the checkout's `cases.json` and the bridge's sources equal those of the frozen commit; CI does not use `--final`, so that later work on the bridge does not break it. The validator of the present checkout must accept the runs; its tests hold one stored good run for that.

### D14. Frozen commit and folders

The anchor check refuses every file in the checkout that is not part of the commit, so nothing is ever built or written there. No new exclusion is added to `walk_checkout`. Each computer has under its work root:

- `src`: a clone at the commit. The driver runs only from here, and nothing is built in it.
- `build`: a second clone at the same commit, for all builds.
- `bin`: the built bridge, relay, radio program and apps. `--host` and `--emit-anchor --binary-path` name files here.
- `runs`: temporary folders and records.

`products.json`, the baseline result and the anchors are written outside every checkout and copied into the evidence folder only when both anchors exist, because an anchor lists each file that is not ignored. `products.json` holds the commit and the hashes of the bridge (before and after signing), relay, radio program, fixture app and fixture test app. The driver's private configuration takes the expected app hash from it, so a phone with an older fixture is refused.

The runs start after the branch is reviewed and the gate has passed. A later change in the bridge, the driver, the cases or the fixture makes a new frozen commit. Rows whose evidence it can touch run again; for each other row the ledger says why the older run still holds. All runs, also failed and blocked ones, are kept and listed.

### D15. Ledger

`docs/evidence/native-bridge-acceptance/ledger.md`: one line for each checkbox of the issue and platform with result, evidence and what is not shown. Results: `PASS`, `FAIL`, `EXCEPTION`, `REUSED`, `FIXED` (a code or tool item, with commit and test), `RETIRED`, `LINKED` (belongs to #89 or #103). The two old Windows direct records (`7d1334d1…`) are reviewed for private data and published unchanged under `docs/evidence/native-bridge-acceptance/retained/`, with the archive's hash and the hashes inside; when the review finds a private value, a redacted copy with the original hashes is published and says so. The two macOS records have their own line: the archive was not found, their content is no longer shown, and the new runs stand in their place. The ledger also lists the digests of the other archives, whether each file still exists, and the findings of the retired ETW tools.

## Risks / Trade-offs

- [Chrome changes what a helper in between sees] → the relay run and the direct run are compared: same messages, same end of links, exit within the same limit.
- [The Windows monitor slows the bridge] → the transfer case also runs once without the monitor; the ledger names a difference.
- [The audit log wraps faster than one step] → `Blocked`; then the steps get shorter. The monitor enlarges the log to 256 MB (D8). Windows takes the old size back, but the file keeps its larger size until the log is cleared, which the monitor never does. The owner accepts that (2026-12-28).
- [WinRT makes its own hidden window or registry key] → a measured violation, not a tool fault. The row is `FAIL`, and the owner gets the finding. No rule is relaxed for it.
- [A phone, the PC or the Mac is away] → the row stays open and the owner is asked.
- [The Mac's `adb` cannot reach the PC's server] → a loopback tunnel from this container; never `adb tcpip`.
- [Clock differences] → each case measures the phone's offset; a bound that is too wide is `Blocked`.

## Migration Plan

None for users. The bridge's launch check ships with the next release. To go back, revert the commit; evidence files stay.

## Open Questions

None.
