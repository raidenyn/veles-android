Order: groups 1 to 8 are code and do not depend on each other except where a task says so. Group 9 needs them all, 10 freezes the commit, 11 to 13 use the frozen commit. Each code task ends with its tests green and its own commit.

## 1. Key erasure within 1 second

- [x] 1.1 `RecoveryKeys`, `PairingExecution` and `EnrollmentSession` refuse every use after their erasure under one lock each; `SessionActivation` gets its MAC from `RecoveryKeys`. Tests show that an erasure before the check of an activation record keeps the incomplete record (design D1). (evidence: testDebugUnitTest session.* pairing.* at b1c2f0f)
- [x] 1.2 `PhonePairingMachine.eraseNow()` with `keyGuard`: the own identity is read before the keys are derived, nothing is installed after the erasure, the operation slot is free, the peer binding stays. Tests hang each trust store call. (evidence: testDebugUnitTest pairing.* sharing.* protocol.* at 4d2fd00)
- [x] 1.3 `PhoneSessionEngine.deliver` still reports a completed removal after an external teardown. The existing race test also runs with more than 1 s before the deletion ends. (evidence: testDebugUnitTest session.* sharing.* delivery.* at 5531e3e)
- [x] 1.4 `SessionHost`: watchdog after a link loss, `eraseKeysNow`, and a shutdown that cannot wait for a pairing mutex. Tests use virtual time (needs 1.1 to 1.3). (evidence: testDebugUnitTest sharing.* at f68634f)
- [x] 1.5 Extension: `ClientMachine.eraseNow()` and `PairingLink.eraseInTime()` for every way a pairing ends, with a test per hanging step, for a cancel followed by a link loss, and for a loss without a running panel. (evidence: vitest test/pairing test/connector at aae2aa3)
- [x] 1.6 Phone: an authenticated record type that pairing does not allow or an `app_error` deletes the incomplete record; a record that does not open keeps it (design D6a). (evidence: testDebugUnitTest pairing.* sharing.* protocol.* at 4d2fd00)

## 2. Phone: local notification, failures, backup and logs

- [x] 2.1 `UserNotifierOtpMessageHandler` posts the notification when the settings read or the copy fails. (evidence: testDebugUnitTest, detekt, spotlessCheck at cce9195)
- [x] 2.2 `OtpNotificationGate`; `NotificationListener` removes the bank's notification only when Veles can post. (evidence: testDebugUnitTest; NotificationListenerTest on the emulator 19/19 at af17c9a)
- [x] 2.3 An unexpected failure in the session scope or a Bluetooth server call ends sharing with `Failed`; a failure of an old scope changes nothing. (evidence: testDebugUnitTest sharing.* at dec40a8)
- [x] 2.4 Backup rules with the three exclusions, and the two tests of design D4. (evidence: testDebugUnitTest, lintDebug, check-raw-log, scriptsTest at c1bebe6)
- [x] 2.5 `HandlerChainReloader` uses `VelesLog`; `check-raw-log.sh` refuses the other log calls, with a self-test for each form. (evidence: testDebugUnitTest, lintDebug, check-raw-log, scriptsTest at c1bebe6)

## 3. Extension: late answers, pairing queue, text and console

- [x] 3.1 The page's request limit is 35 s; tests for success and error at 30.5 s, silence until 35 s, and a late success after that. All tests that advance 30 s are adapted. (evidence: npm test, typecheck, lint at 3b20a9c)
- [x] 3.2 `PairingLink` uses `SerialQueue`; the 17th unfinished message ends this pairing only. (evidence: vitest pairing+connector, sessionLoopbackCheck, lint, typecheck at a2b7d48)
- [x] 3.3 The reset offer tells the user to reload first. (evidence: vitest pairing+connector, sessionLoopbackCheck, lint, typecheck at a2b7d48)
- [x] 3.4 The extension deletes its incomplete record in the cases of design D6a, on the pairing connection and in a recovery session; a lost link still keeps it. (evidence: vitest pairing+connector, sessionLoopbackCheck, lint, typecheck at a2b7d48)
- [x] 3.5 ESLint `no-console` for `src/`, the two calls removed, and the silence assertion in the pull, push and pairing loopback tests. (evidence: vitest pairing+connector, sessionLoopbackCheck, lint, typecheck at a2b7d48)

## 4. Limits

- [x] 4.1 Phone: named constants, the test over all names of `limits.json`, and the missing boundary tests of design D7. (evidence: testDebugUnitTest, detekt, spotlessCheck at f2cbe26)
- [x] 4.2 Extension: the same (after 3.1 and 3.2). (evidence: npm test, typecheck, lint at 98a8bd0)
- [x] 4.3 Host: public reassembly constants, the full name list in `tests/core.rs`, and real tests for the 65th device in a second and the 1,025th of a scan. (evidence: host cargo test, veles-crypto tests, bridgeHostLint, rustTest, rustLint at 882b54a)

## 5. Hostile input

- [x] 5.1 Phone: seeded generator and campaigns for the decoders, `PhoneSessionEngine`, `PhonePairingMachine` and the JNI entry (after group 1). (evidence: testDebugUnitTest, detekt, spotlessCheck at 386c603)
- [x] 5.2 Extension: seeded generator and campaigns for the decoders, stored data, `ReconnectEngine`, the pairing client and the WASM entry (after groups 1 and 3). (evidence: npm test, typecheck, lint at c2f90f4)
- [x] 5.3 Crypto core: campaign with live handles and changed valid exchanges. (evidence: rustTest, bridgeHostFuzzSmoke, workflow contracts, scriptsTest at df2ad35)
- [x] 5.4 Host: Gradle task `bridgeHostFuzzSmoke` and its step in the Linux test job, with the contract tests of the workflow. (evidence: rustTest, bridgeHostFuzzSmoke, workflow contracts, scriptsTest at df2ad35)
- [x] 5.5 The malformed rows of `encoding.json` run through the product decoders of the phone and the extension. (evidence: npm test, testDebugUnitTest, protocolCheck, a renamed test fails the conformance check at 3d7b6bd)
- [x] 5.6 The three deferred conformance scenarios name their Kotlin and TypeScript tests, and the checks verify that these exist. (evidence: npm test, testDebugUnitTest, protocolCheck, a renamed test fails the conformance check at 3d7b6bd)

## 6. Crypto core memory

- [x] 6.1 `Pairing::exchange` reserves the transcript before the first write, `scalar()` wipes its copy, and a test checks the capacity. (evidence: host cargo test, veles-crypto tests, bridgeHostLint, rustTest, rustLint at 882b54a)

## 7. Harness follow-ups

- [x] 7.1 Evaluator provenance is empty outside a checkout that tracks the files. (evidence: evaluator unittest, scriptsTest, workflow contracts at 6d39be2)
- [x] 7.2 `evaluator-hashes.json` and its guard test, with the recorded reasons for today's two differences. (evidence: evaluator unittest, scriptsTest, workflow contracts at 6d39be2)
- [x] 7.3 The two-computer analysis refuses unfit captures with a message for each case, and still gives the recorded result for the committed capture. (evidence: evaluator unittest, scriptsTest, workflow contracts at 6d39be2)
- [x] 7.4 The launcher tests assert that the wrapper was used. (evidence: evaluator unittest, scriptsTest, workflow contracts at 6d39be2)
- [x] 7.5 `check-tooling.yml` runs these test modules, and the component map selects `tooling` for the scripts folder. (evidence: evaluator unittest, scriptsTest, workflow contracts at 6d39be2)

## 8. Gate C tools

- [x] 8.1 `DELIVERY_TIMES` and `DROP_IDENTITY_KEY` in the debug build, absent from the release build. (evidence: testDebugUnitTest, releaseHookGuard; droppedIdentityKeyLeavesTrustUnusable on the emulator at bd59863)
- [x] 8.2 `docs/checks/gate_c_timing.py` with tests for a good run and for each reason to fail. (evidence: test_gate_c_timing, check_offline at 32b12b3)
- [x] 8.3 `docs/checks/leak_scan.py` with its self-test. (evidence: docs/checks tests and leak_scan --self-test at cd787b6)
- [x] 8.4 `docs/checks/check_gate_c_matrix.py` with tests, and `docs/gate-c/matrix.json` with every required row as `NOT RUN`, `REUSED`, `AUTOMATED` or `EXCEPTION`. (evidence: docs/checks tests and check_gate_c_matrix at ba1698d)
- [x] 8.5 `docs/otp-20-gate-c-runbook.md`: devices, preparation, each case with its commands and expected result, restoring, adjudication. Pages of the five new capabilities and their entries in `docs.json`. (evidence: check_site, check_offline, check_agent_files; the five spec pages are written when the change is archived, since they import the files that archive creates at ca617ad)

## 9. Automated proof

- [x] 9.1 The documented checks of every touched component pass, and the verify gate passes. (evidence: verify gate task-end at 01ca1f2)
- [x] 9.2 The long campaign run (`VELES_CAMPAIGN_RUNS`, and 1,000,000 runs per host target) has no finding; seeds, counts and results are recorded. (evidence: campaigns.md, no findings at 01ca1f2)

## 10. Freeze

- [x] 10.1 One commit is named in the evidence manifest. App, extension and hosts are built from it and installed on the test devices; the identities are recorded. Other threads agreed to the use of the devices, and the settings to restore are noted. (evidence: manifest.json at 7707b4f)

## 11. Physical runs on the frozen commit

- [x] 11.1 Locked phone run on the NE2215, judged by `gate_c_timing.py`. (evidence: gate_c_timing: locked phone run pass at 87b384b)
- [x] 11.2 New phone cases: permission revoked and process ended in a protected session, Bluetooth off and on in a pull or push, ninth client, notifications blocked, key loss and a damaged trust store. (evidence: phone-cases.md at 87b384b)
- [x] 11.3 New computer cases on Windows and macOS: bridge removed and replaced while connected, a connect to a phone that stopped sharing, a damaged trust store of the extension. (evidence: computers.md, rerun.md at 87b384b)
- [x] 11.4 Regression pass on Windows and on macOS as design D13 lists it, two phones included. (evidence: regression.md, leaks.md at 87b384b)
- [x] 11.5 Backup content and leak scan over all captures. (evidence: regression.md, leaks.md at 87b384b)
- [x] 11.6 Device settings, apps and profiles are back in the noted state. (evidence: manifest.json restored note; devices checked after the rerun at 87b384b)

A defect found here is fixed test-first. The fix makes a new frozen commit, and the rows whose code it touches run again. The same holds for product code that an update from `master` brings.

## 12. Evidence

- [x] 12.1 The evidence folder has its manifest and checksums, holds no forbidden data, and the matrix rows link it. (evidence: check_gate_c_matrix valid, SHA256SUMS, leak_scan at 87b384b)
- [x] 12.2 An agent that ran no case adjudicates the raw records; its report is committed and its corrections are made. (evidence: adjudication.md at 87b384b)

## 13. Gate C decision

- [x] 13.1 The owner is asked in the task's thread to accept or reject Gate C, with the failed, reused and excepted rows, what is not shown, and that Gate B's matrix is open. The words and the date are recorded in the matrix and in `brainstorm.md`. Without an acceptance the pull request does not merge. (evidence: matrix decision ACCEPTED, brainstorm.md at 87b384b)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
