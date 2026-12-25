## 1. Phone

- [x] 1.1 Encode a pushed event and an unsolicited policy report; unit tests match the shared encoding fixtures byte for byte (evidence: OtpRecordCodecTest and detekt at 216e492)
- [x] 1.2 Add the per-session push queue; unit tests with an injected clock prove the 10-second limit, three retransmissions, the drop, the 16-reference limit and settlement, and the shared retransmission trace runs in the Kotlin conformance suite (evidence: PushQueueTest and ScenarioConformanceTest at 22de3bb)
- [x] 1.3 Give the session host the send step and the session callbacks; host tests prove that a record is built only inside the step, that a pending removal refuses it, and that a removal waits for an unanswered push (evidence: SessionHostPushTest and SessionHostRemovalTest at 6dfba48)
- [x] 1.4 Add the push session and the fan-out, and let the coordinator report new event ids; unit tests prove every scenario of `otp-protected-push` that needs no transport (evidence: PushSessionTest, PushFanOutTest, DesktopDeliveryCoordinatorTest, OtpPullHandlerTest at d92a601)
- [x] 1.5 Wire them into the sharing service in release and debug builds; service, boundary, router and pull tests pass, and an armed Gate B fixture holds real pushes back (evidence: testDebugUnitTest, lintDebug, sessionLoopbackCheck, releaseHookGuard at 3fcf131)

## 2. Chrome

- [x] 2.1 Let the pull client receive pushes and the history count them from arrival, with the debug probe as an observer only; unit tests prove merge, one acknowledgement, repeats, malformed events, revocation during a push and a push during a pull, and the bundle guard passes (evidence: npm test, typecheck, lint, format, build, test:bundle at 2c992cf)
- [x] 2.2 Show a pushed code and the row text; app tests prove appearance without a click, isolation of a second phone, and that a pushed code replaces the text of an empty pull (evidence: npm test, typecheck, lint, format, build, test:bundle at 2c992cf)
- [x] 2.3 Reconnect by itself after Chrome ended a session because of a broken record sequence; app tests prove recovery with and without a waiting pull, the limit of three, recovery after a user disconnect and a new manual connect, and that revoked, removed, reset and failed phones stay disconnected (evidence: npm test, typecheck, lint, format, build, test:bundle at 4ba9ef8)

## 3. Loss

- [x] 3.1 Extend the delivery loopback with the real fan-out; `sessionLoopbackCheck` proves lost push, lost acknowledgement, repeated and reordered records, the end after three retransmissions, policy change, stale acknowledgement and recovery by a pull (evidence: sessionLoopbackCheck 34 passed, GattTransportBudgetTest, host fragmentation test at d3aa332)
- [x] 3.2 Add the debug-only command that drops the next push or acknowledgement; unit tests prove that exactly one matching record is dropped, and the release guard finds neither the command nor its class (evidence: RecordFaultsTest, detekt, lintDebug, releaseHookGuard at 009db2f)

## 4. Documentation

- [x] 4.1 Update `docs/android.md` and the Gate B runbook, and record the owner's Gate B decision in the RFC; the docs checks pass (evidence: check_site.py, docs checks unittest, gate-b journey tests at 19fc9e6)

Not a task here: the page `docs/dev/specs/otp-protected-push.mdx` and its `docs.json` entry are added right after the archive step, on the same branch, because the site check rejects a page whose main spec does not exist yet. `plan.md` has the content.

## 5. Verification

- [x] 5.1 Run the affected-node checks, both release guards and `sessionLoopbackCheck`; all pass (evidence: verify-gate turn-end, sessionLoopbackCheck, protocolCheck, android tests/detekt/lintDebug, assembleRelease, releaseHookGuard, web checks at 4576876)
- [x] 5.2 Run the push scenarios with a real phone and Chrome on Windows, and record the results for the pull request (evidence: NE2215 Android 15, Chrome 159.0.8154.113, Windows 10.0.26300.10251: every Task 13 scenario and the scan passed at 7cb4299)
- [x] 5.3 Run the push scenarios with Chrome on macOS, and the two-computer scenarios with both, and record the results for the pull request (evidence: same phone, macOS Chrome 159.0.8154.113 with the signed test host: the Task 14 scenarios, two computers and the scan passed at 7c5ecaf)
- [x] 5.4 Run the loss scenarios on Windows and on macOS, and record injected fault, timeout, acknowledgement, recovery and cleanup for each, apart from the results of 5.2 and 5.3 (evidence: every loss row on Windows and macOS with NE2215, at b316030 and 2960e86; details below)
  - Run at b316030: all loss rows on Windows; dropped push, dropped acknowledgement and one computer of two without Bluetooth on macOS. Run at 2960e86: on Windows a refresh and a lock after a dropped acknowledgement (reconnect at about 20 s and 250 s) and 5 idle minutes without a reconnect; on macOS the phone's Bluetooth off with a push unanswered. On macOS also the computer's Bluetooth off for 25 s: the three automatic attempts fail during the outage, then after a bridge restart and a connect by hand each code is there once.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
