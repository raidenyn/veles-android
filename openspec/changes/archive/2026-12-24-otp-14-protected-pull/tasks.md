## 1. Phone

- [x] 1.1 Encode event lists and policy reports; unit tests match the shared encoding fixtures byte for byte (evidence: OtpRecordCodecTest 7/7 and detekt at 56c534c5)
- [x] 1.2 Add the production pull handler behind a factory interface of the transport; unit tests prove each answer, the acknowledgement rules, the redacted log lines and the exact boundary entries (evidence: OtpPullHandlerTest 13/13, TransportBoundaryTest 6/6 and detekt at 0c8a5fe4)
- [x] 1.3 Make it the one responder in release and debug builds, with the armed fixture taking over; router, service and loopback tests pass, and a test keeps release pairing closed while Gate B is open (evidence: testDebugUnitTest, sessionLoopbackCheck, releaseHookGuard, detekt, spotlessCheck at 225d1a79) (The release-pairing test was later removed, when the owner widened the Gate B waiver.)

## 2. Chrome

- [x] 2.1 Add the strict decoder for events and policy reports; the shared encoding fixtures and the extra bounds tests pass (evidence: records.test.ts 31/31, typecheck and lint at f7f9322c)
- [x] 2.2 Add the in-memory history; tests with injected clocks prove merge, limit, expiry on both clocks, clearing and late answers (evidence: history.test.ts 15/15, typecheck and lint at 259daf04)
- [x] 2.3 Add the pull client; tests prove the opening pull, one outstanding pull, every row of design D6, the 10-second limit and interruption (evidence: pull.test.ts 39/39, typecheck and lint at 72a22b0a)
- [x] 2.4 Wire both into the connector; app tests prove reconnect pulls, isolation of a failing phone, no reconnect loop, and clearing on revoke, removal, reset, store failure and port closure; the debug hooks use the same pull and hide real content, and the production bundle guard passes (evidence: npm test, typecheck, lint, test:bundle 8/8 at 36ae74ad)
- [x] 2.5 Show the pull result, the refresh button and the recent codes; view-model and page tests prove the texts, exact amounts and disappearance on expiry (evidence: npm test 816, test:bundle 8/8 at 310aa460; connector browser script passes its connector-page checks in Docker Chromium and stops at the tab-discard step, as the base commit does)

## 3. End to end

- [x] 3.1 Add a loopback of the real Kotlin coordinator, handler and engine with the real TypeScript engine, pull client and history; it passes in `sessionLoopbackCheck` with policy change, eviction, expiry, lost answer, lost acknowledgement, stale record, sharing off and unknown peer (evidence: sessionLoopbackCheck 22/22 at b26cc3d6)

## 4. Documentation

- [x] 4.1 Update `docs/android.md` and the Gate B runbook, and record the Gate B waiver in the RFC; the docs checks pass (evidence: check_site, 212 docs checks and gate-b journey checks at 322463fd)

Not a task here: the two capability pages under `docs/dev/specs/` and their `docs.json` entries are added right after the archive step, on the same branch, because the site check rejects a page whose main spec does not exist yet. `plan.md` has the content.

## 5. Verification

- [x] 5.1 Run the affected-node checks, both release guards and `sessionLoopbackCheck`; all pass (evidence: android unit, detekt, lint and release guard, web format, lint, types, tests, build and bundle, sessionLoopbackCheck 22/22 at ad37b017)
- [x] 5.2 Run the device scenarios with a real phone and Chrome on Windows, including the log and storage scan, and record the results for the pull request (evidence: scenarios 1 to 12 and the scan on NE2215, Android 15, with Chrome 159 on Windows 11 at 8c480531)
- [x] 5.3 Run the short device scenario with Chrome on macOS and record the results for the pull request (evidence: connect, locked refresh, unlock and refresh, reconnect, revoke and storage scan with Chrome 159 on macOS 26.5.2 and NE2215 at 44c200d3)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
