Planning: detailed

# Harden the external-device feature and close Gate C: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the audited gaps, prove the bounds with seeded campaigns, run the physical cases on one frozen commit, and give the owner one matrix to accept or reject.

**Architecture:** Small changes in the existing places of each component, each with its test. Tools for the evidence live in `docs/checks/`. Physical runs start only after the code is frozen.

**Tech Stack:** Kotlin with JUnit, Robolectric and `runTest`; TypeScript with Vitest; Rust 1.98; Python 3 `unittest`; Gradle; GitHub Actions.

**Spec:** `design.md` (sections D1 to D13) and `specs/` in this folder. Read the named design section before each task: it holds the reasons and rules that this plan does not repeat.

## Global Constraints

- No wire, `limits.json` or stored-form change. No new dependency. No signing key change.
- Unit tests never sleep and never read the wall clock. A campaign is bounded by a count.
- New functions score at most 15: `python3 -I verify/complexity/cli.py show <files>` before the change, `update` after an improvement. At or near the limit today: `PhoneSessionEngine.deliver` 15, `SessionHost.cancelPairings` 15, `PhoneSessionEngine.sealApplication` 13, `NativeConnectorPort.handleMessage` 13, `PhonePairingMachine.onActivationCommit` 12, `PairingLink.start` 12.
- Every new extension test file goes into `scripts.test` in `web-extension/package.json`.
- Commits: `type(scope): description`, scope of the component, ending with the co-author line. Read `.agents/hooked-rules/repo-commit-types.md` first.
- No code, key, installation id, address, label, account name or serial number in a committed file. Test values are synthetic.
- Read the `AGENTS.md` of each folder before the first change in it.
- Skill, rule and configuration files name no issue number.

Short paths: `M/` = `android/app/src/main/java/me/nagaev/veles/`, `T/` = `android/app/src/test/java/me/nagaev/veles/`, `W/` = `web-extension/`.

Test commands:
- Android, one class: `cd android && ./gradlew testDebugUnitTest --tests 'me.nagaev.veles.<package>.<Class>'`.
- Extension, one file: `cd web-extension && npx vitest run test/<file>` (`./gradlew rustWasm` once before).
- Host: `cd native-bridge/host && cargo test --locked <name>`. Crypto core: `./gradlew rustTest`.
- Docs tools: `python3 -m unittest discover -s docs/checks`.

## Review Focus

1. **A link loss while the pending record is being written, and a revocation of the same peer at that moment.** The revocation still finds the connection and waits. Test in Tasks 2 and 5.
2. **Two endings of one pairing at once** (cancel and link loss, tick timeout and link loss). The operation slot is given back once and the keys are erased once. Test in Tasks 2 and 5.
3. **Sharing stopped and started again quickly while an old step still hangs.** The old step changes nothing in the new run. Test in Tasks 4 and 8.
4. **Automatic copy with a blocked OTP channel.** The code is copied, the bank's notification stays, the app does not crash. Test in Task 7.
5. **A bridge answer at 30.5 s for one phone while another phone is delivering a code.** The code arrives and the other phone stays connected. Test in Task 11.

## Order

Tasks 1 to 4 build on each other. Task 5 is the extension's counterpart and independent. Tasks 6 to 14 are independent, except that 12 needs 5 and 11, 13 needs 4, 16 needs 1 to 4 and 15, and 17 needs 5 and 10 to 13. Task 27 needs all code tasks, and Tasks 28 to 34 follow in order. After every task the branch builds and its tests pass.

---

### Task 1: Key holders refuse use after erasure (tasks.md 1.1)

**Files:** Modify `M/session/ReconnectKeySchedule.kt` (`RecoveryKeys`), `M/pairing/ActivationEngine.kt`, `M/pairing/PairingExecution.kt`, `M/pairing/EnrollmentSession.kt`. Test `T/session/RecoveryKeysTest.kt`, `T/pairing/ActivationEngineTest.kt`, `T/pairing/PairingExecutionTest.kt`, `T/pairing/EnrollmentFlowTest.kt`.

**Interfaces, produces:**
- `RecoveryKeys.clientMac(message: ByteArray): ByteArray` and `phoneMac(message: ByteArray): ByteArray`: HMAC-SHA-256; both throw `SessionReject` after `erase()`. `erase()` and the MACs share one lock.
- `PairingExecution`: `exchange`, `confirm`, `finish`, `close` share one lock; after `close()` the first three throw `IllegalStateException` as today.
- `EnrollmentSession`: `ownIdentityFrame`, `open`, `transcript`, `prepareFrame`, `verifyActivation`, `activationCompleteFrame`, `appErrorFrame` and `erase()` share one lock; after `erase()` all but `erase` throw `EnrollmentReject`. `persist` does not hold the lock during a store call; it sets `persistedPeerId`, `transcript` and the fingerprint under the lock and only when not erased.

- [ ] **Step 1: Failing tests.**
  - `erasedRecoveryKeysRefuseAMac`: `keys.erase()`, then `clientMac(...)` throws `SessionReject`.
  - `erasureBeforeTheCheckKeepsTheIncompleteRecord`: a trust fake with a `PENDING` peer, a recovery context, `recovery.erase()`, then `handle(ACTIVATION_COMMIT, <valid mac>)`. Throws `SessionReject`; the peer is still `PENDING`; `revoke` was not called.
  - `everyUseAfterErasureIsRefused` for `EnrollmentSession`: one assertion per function above.
  - `aLateWriteInstallsNothing`: `addPending` waits on a `CompletableDeferred`; `erase()`; complete it. `persistedPeerId` and `pairFingerprintDisplay` are null, the store holds the record, `prepareFrame()` throws.
- [ ] **Step 2: Run** the four classes. Expected: the new tests fail.
- [ ] **Step 3: Implement.** `SessionActivation` builds its MAC input as before and calls `clientMac` or `phoneMac`; the byte arrays of `RecoveryKeys` become `internal` to the session package's tests only where a test needs them. A `null` recovery value still counts as unverifiable, a refused one does not.
- [ ] **Step 4: Run** the four classes and `T/pairing/ActivationInterruptionTest.kt`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): refuse the use of erased session and pairing keys`.

### Task 2: The pairing machine can be erased from outside (tasks.md 1.2, 1.6)

**Files:** Modify `M/pairing/PhonePairingMachine.kt`, `M/pairing/EnrollmentSession.kt`, and the fakes of `PairingConnection` in `T/sharing/SessionHostTest.kt` and `T/sharing/SessionHostRoutingTest.kt`. Test `T/pairing/PhonePairingMachineTest.kt`, `T/pairing/PairingTestBase.kt`.

**Interfaces, produces:** `PairingConnection.eraseNow()`: not suspending, idempotent, takes no coroutine mutex. `RejectingPairingConnection.eraseNow()` does nothing. `EnrollmentSession.create(...)` is not suspending and takes `identity` (the value that `trust.identity()` returns) in place of `trust` for the own record; it keeps `trust` for `persist`.

- [ ] **Step 1: Failing tests** (store calls wait on a `CompletableDeferred`; call `eraseNow()` from the test while the frame call is suspended):
  - `erasedWhileTheIdentityIsRead`: no enrollment keys afterwards, `PairingExecution.isClosed`, the resumed call returns `preauth_reject` and disconnect, `enrollmentKeysForTest()` is null.
  - `erasedWhileThePendingRecordIsWritten`: the record stays, no prepare frame is returned, the fingerprint callback was not called, `boundPeerId()` is still the peer while the write is suspended (the machine's own `reject()` clears it afterwards, when no write runs any more).
  - `erasedWhileACommitIsConfirmed`: the store's confirm finishes, no `activation_complete` is returned, no `revoke`.
  - `anErasedPairingGivesItsSlotBackOnce`: after `eraseNow()` and then `onDisconnect()`, a second connection can start, and a third is refused while the second runs.
  - `nothingStartsAfterTheErasure`: `eraseNow()`, then a valid `pairing_request`: rejected, no core handle was opened.
- [ ] **Step 2: Run** the class. Expected: does not compile, then the tests fail.
- [ ] **Step 3: Implement** by design D1: a `keyGuard` object, an `erased` flag, and the slot (`holdsOperation`) read and written only under `keyGuard`. `openEnrollment` calls `trust.identity()` first, then runs `finish()`, `create()` and the assignment in one `keyGuard` section; when `erased` is set it wipes what it has and throws `EnrollmentReject`. Read `session.sessionIdHex` into a local before each `trust.confirm`.
- [ ] **Step 4: Run** all classes in `T/pairing/`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): erase pairing keys while a step still runs`.
- [ ] **Step 6: Failing tests** for design D6a: `aTypeThatPairingDoesNotAllowDeletesTheIncompleteRecord` in the states `AWAITING_COMMIT` and `COMMITTED_WAITING_ACK` with a sealed `pull_request`; `anAppErrorDeletesTheIncompleteRecord` in the same states; `aRecordThatDoesNotOpenKeepsIt` (changed tag, wrong sequence, unknown type, short proof); `anActiveRecordIsNotTouched`; `beforeTheRecordIsWrittenNothingIsDeleted`.
- [ ] **Step 7: Implement:** `internal class EnrollmentTypeReject : EnrollmentReject` (make the parent open when needed), thrown by `EnrollmentSession.open` after the authentication. `onProtectedRecord` catches it and calls `eraseIncompleteFailure(session, peerId)` when `persistedPeerId` is set. `APP_ERROR` gets its own branch with the same deletion. Any other allowed type without a handler stays a plain reject.
- [ ] **Step 8: Run** `T/pairing/`, then **commit** `fix(android): delete the incomplete record after a forbidden pairing record`.

### Task 3: A completed removal is reported after an outside teardown (tasks.md 1.3)

**Files:** Modify `M/session/PhoneSessionEngine.kt`. Test `T/session/CloseAfterReplyTest.kt`, `T/session/PhoneSessionEngineHandshakeTest.kt`.

- [ ] **Step 1: Failing tests.** `aRemovalThatEndsAfterTheTeardownIsReported`: a handler with `closeAfterReply = true` waits; `engine.teardown()`; release. `onInbound` returns exactly `[Terminated("removal")]`, without `Send`. `anOrdinaryHandlerAfterTheTeardownReportsNothing`: the same with `closeAfterReply = false` returns an empty list. `teardownWhileSigningDropsTheEphemeralKey`: `signDer` waits, `teardown()`, the test accessor for the ephemeral pair is null, and the resumed call returns nothing.
- [ ] **Step 2: Run** both classes. Expected: the new tests fail.
- [ ] **Step 3: Implement** `private fun afterTeardown(closeAfterReply: Boolean, type: Int): List<SessionEffect>` and call it at the `CLOSED` check in `deliver`; the complexity of `deliver` stays at 15 or below. `onClientHello` sets the `ephemeralKeyPair` field, under `finality` and only when not `CLOSED`, before it signs.
- [ ] **Step 4: Run** all classes in `T/session/`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): report a removal that ends after the link is lost`.

### Task 4: Watchdog and bounded shutdown in the session host (tasks.md 1.4)

**Files:** Modify `M/sharing/SessionHost.kt`, `M/session/SessionLimits.kt`. Test `T/sharing/SessionHostTest.kt`, `T/sharing/SessionHostRemovalTest.kt`, `T/sharing/SharingServiceTest.kt`.

**Interfaces:** Consumes `PairingConnection.eraseNow()`, `PhoneSessionEngine.teardown()`. Produces `SessionLimits.DISCONNECT_CLEANUP_MAX_MS = 1_000L` and `SessionLimits.FORCED_ERASURE_MS = 800L`.

- [ ] **Step 1: Failing tests** in `runTest` virtual time:
  - `keysAreErasedWithinASecondWhenAStepHangs`: a handler never returns, `onDisconnected`, advance 799 ms: not erased; advance to 800 ms: `keysErasedForTest` is true.
  - `pairingKeysAreErasedWithinASecond`: the same with a pairing that hangs in `trust.identity()`.
  - `aHungStepIsNotCancelled`: the deletion of a removal is released at 1,500 ms; the record is deleted.
  - `removalSettlesRemovedAfterTheWatchdog`: `removalSettlesRemovedWhenADisconnectRacesTheDeletion` with 1,500 ms before `ops.allow()`; result `REMOVED`.
  - `shutdownReturnsWhileAPairingStepHangs`: `shutdown()` ends at 800 ms, keys erased, waiting callers settled with `false`, the removal with `KEPT_NO_RESPONSE`.
  - `anOrderedTeardownStopsTheWatchdog`: no forced erasure after a normal end.
- [ ] **Step 2: Run** the classes. Expected: the new tests fail.
- [ ] **Step 3: Implement** `private fun eraseKeysNow(live: Live)` and `private fun releaseLocked(live: Live)` (the part of `teardownLocked` after the pairing's `onDisconnect`, without a suspension) by design D1. Remove `SHUTDOWN_TIMEOUT_MS`.
- [ ] **Step 4: Run** all classes in `T/sharing/`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): erase session keys within a second of a lost link`.

### Task 5: The extension's pairing keys are erased in time (tasks.md 1.5)

**Files:** Modify `W/src/pairing/client-machine.ts`, `W/src/pairing/link.ts`. Test `W/test/pairing/client-machine.test.ts`, `W/test/connector/close-peer.test.ts`, `W/test/connector/pairing-app.test.ts`.

**Interfaces, produces:** `ClientMachine.eraseNow(): void`; in `src/connector/limits.ts` `DISCONNECT_CLEANUP_MAX_MS = 1_000` and `PAIRING_FORCED_ERASURE_MS = 800`.

- [ ] **Step 1: Failing tests** with injected timers and store calls that wait:
  - `eraseNow during the key derivation installs no key`: hold the WebCrypto import of `#onConfirmA`, call `eraseNow()`, release: the machine holds no key and `onFrame` rejects or returns no frame.
  - `eraseNow before authentication sends no reject frame`.
  - `eraseNow keeps the pending record and the bound peer`; `cancel()` afterwards deletes the pending record.
  - `an activation confirmed after the erasure ends active without an ack`.
  - `a failed confirm after the erasure revokes the proof of the right session`.
  - In the link: hang the store, then for each of `terminate`, `cancel`, `dispose` and the port's close event: at 799 ms the keys are there, at 800 ms they are erased. One more case: `cancel`, then the close event; one: a loss with no running panel; one: `closePeer` during a hung write still waits for this link.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement** by design D1, "Extension, pairing link": private `eraseInTime()` in `PairingLink` (a second call changes nothing, an ordered end clears the timer), the `ended` flag in `ClientMachine`, locals in `#onConfirmA`.
- [ ] **Step 4: Run** the three files and `test/connector/revocation-integration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(web-extension): erase pairing keys within a second of a lost link`.

### Task 6: The notification does not depend on settings or clipboard (tasks.md 2.1)

**Files:** Modify `M/otp/handlers/UserNotifierOtpMessageHandler.kt`. Test: extend the existing JVM class `T/otp/handlers/UserNotifierOtpMessageHandlerTest.kt`; its tests stay, as does the instrumented class of the same name.

- [ ] **Step 1: Failing tests** `postsWhenTheSettingsReadFails`, `postsWhenTheCopyFails` (a `SecurityException` from the clipboard): one notification with the code, not marked as copied. `postsAsCopiedWhenTheCopyWorks`.
- [ ] **Step 2: Run.** Expected: the first two fail.
- [ ] **Step 3: Implement** `private suspend fun copyIfEnabled(code: String): Boolean`: rethrows `CancellationException`, returns `false` for every other exception, and logs only the exception's class name through `VelesLog`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): post the code when the clipboard or settings fail`.

### Task 7: The bank's notification stays when Veles cannot post (tasks.md 2.2)

**Files:** Create `M/otp/OtpNotificationGate.kt`, `T/otp/OtpNotificationGateTest.kt`. Modify `M/otp/NotificationListener.kt`, `M/otp/NotificationListenerEntryPoint.kt`. Test the listener where its cancel is tested today: `android/app/src/androidTest/java/me/nagaev/veles/otp/NotificationListenerTest.kt`.

**Interfaces, produces:** `class OtpNotificationGate @Inject constructor(@ApplicationContext context: Context) { fun canPost(): Boolean }`. True when `areNotificationsEnabled()` and the OTP channel is missing or its importance is not `IMPORTANCE_NONE`. Any exception gives `false`. The listener gets it as one more optional constructor override, like the present ones, with the entry point as the default; the present tests pass an open gate.

- [ ] **Step 1: Failing tests:** the gate with notifications off, channel blocked, channel missing, all allowed; the listener keeps the source for `ACCEPTED` with a closed gate, cancels it with an open one, and keeps it for the other results. With a blocked channel and automatic copy on, the code is still copied and nothing throws.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Only the condition of the `cancelNotification` call changes.
- [ ] **Step 4: Run** `T/otp/` and, on the emulator or a debug phone agreed with the other threads, `cd android && ./gradlew connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=me.nagaev.veles.otp.NotificationListenerTest`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): keep the bank notification when Veles cannot post`.

### Task 8: A sharing failure ends sharing only (tasks.md 2.3)

**Files:** Modify `M/sharing/SharingService.kt`, `M/sharing/SharingGattServer.kt` (`guarded`). Test `T/sharing/SharingServiceTest.kt`, `T/sharing/SharingGattServerTest.kt`.

- [ ] **Step 1: Failing tests:** `anUnexpectedFailureEndsSharingAsFailed` (an `IllegalArgumentException` in a child of the session scope), `aMissingNativeLibraryEndsSharingAsFailed` (`UnsatisfiedLinkError` from the core provider), `aFailureOfAnOldScopeChangesNothing` (stop, start, then fail the old scope: state stays `Advertising`), `anUnexpectedStackExceptionFails` (`IllegalArgumentException` from a server call: `Failed`; `SecurityException`: the permission state as today).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** by design D3. The handler compares the scope that it was made for with `sessionScope` on the main thread. Log the class name only.
- [ ] **Step 4: Run** `T/sharing/`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): end only sharing on an unexpected failure`.

### Task 9: Backup rules and log check (tasks.md 2.4, 2.5)

**Files:** Modify `android/app/src/main/res/xml/backup_rules.xml`, `android/app/src/main/res/xml/data_extraction_rules.xml`, `M/otp/handlers/HandlerChainReloader.kt` (it gets a `VelesLog` parameter), its construction in `M/otp/NotificationListener.kt`, `HandlerChainReloaderTest.kt`, `android/scripts/check-raw-log.sh`. Create `T/common/BackupRulesTest.kt`. Test the script in `scripts/tests/test_check_raw_log.py`.

- [ ] **Step 1: Failing tests.** `backupAndTransferExcludeTheSameThreeFiles`: `sharedpref` excludes are exactly `test_input_preferences.xml`, `veles_log_config.xml`, `sharing.xml` in all three lists. `everyStoreIsDecided`: scans `M/` for `getSharedPreferences(`, `preferencesDataStore(`, `DataStoreFactory`, `Room.databaseBuilder` and similar calls that the code uses, resolves constants and `R.string` names, and compares the names with an `EXCLUDED` and an `APPROVED` list in the test; an unresolved name fails. Script tests: one fixture line each for `java.util.logging`, `println(`, `printStackTrace(`, `System.out`, `System.err` gives exit 1; a comment with these words in it is allowed only when the present rules allow it.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The reloader logs `"handler reload failed: <class name>"` and counts, no configuration names.
- [ ] **Step 4: Run** the tests, `android/scripts/check-raw-log.sh` (exit 0) and `./gradlew scriptsTest`. Expected: PASS.
- [ ] **Step 5: Commit** twice: `fix(android): keep test text and sharing state out of backups` and `fix(android): send reload errors through the app log`.

### Task 10: Pairing queue, wrong final proof, reset text, console rule (tasks.md 3.2 to 3.5)

**Files:** Modify `W/src/pairing/link.ts`, `W/src/pairing/client-machine.ts`, `W/src/pairing/activation.ts`, `W/src/connector/panels.ts`, `W/eslint.config.js`, `W/src/popup.ts`, `W/src/options.ts`. Test `W/test/pairing/client-machine.test.ts`, `W/test/pairing/activation.test.ts`, `W/test/session/activation-interruption.test.ts`, `W/test/connector/pairing-app.test.ts`, `W/test/connector/multi-phone.test.ts`, `W/test/connector/page-text.test.ts`, `W/test/delivery/loopback.test.ts`, `W/test/session/loopback.test.ts`.

- [ ] **Step 1: Failing tests:** `the 17th unfinished pairing message ends that pairing only` (hold the first message; 16 are accepted; the next ends the link; another phone's session still delivers a code); `terminate resolves with a full queue`; `a wrong activation_complete proof deletes the pending record`; `a commit or ack record keeps the pending record` (it is on the pairing list); `a type that pairing does not allow deletes the pending record` (today's `unauthorized_record_before_active_clears_fingerprint` expects it to stay: change that line); `a record that does not open keeps it`; in a recovery session, `a wrong prepare or complete proof deletes a pending and an activation-pending record` and `never an active one`; `a failing MAC function keeps the pending record`; `a lost link keeps the pending record`; the panel text of design D6, exactly; no `console` method is called during the loopback tests (spy on `log`, `info`, `warn`, `error`, `debug`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** by design D6 and D6a. `receive()` returns a settled promise for a refused message and starts `terminate()`. `#deletePendingRecord` uses `revokePending` when the repository has it. Change only the existing tests whose case is in the table of D6a.
- [ ] **Step 4: Run** the files, `npm run lint`, `npm run typecheck`, and `./gradlew sessionLoopbackCheck`, because a plain Vitest run skips the loopback files. Expected: PASS; a trial `console.log` in `src/` fails the lint (remove it).
- [ ] **Step 5: Commit** as `fix(web-extension): bound waiting pairing messages`, `fix(web-extension): delete the incomplete record after a wrong proof`, `fix(web-extension): advise a reload before a reset`, `chore(web-extension): refuse console calls`.

### Task 11: The bridge's answer decides (tasks.md 3.1)

**Files:** Modify `W/src/connector/port.ts`, `W/src/connector/limits.ts`. Test `W/test/connector/port.test.ts`, `W/test/connector/multi-phone.test.ts`, and the tests that advance 30 s for a request: search `30_000` in `W/test/connector/`, `W/test/delivery/` and `W/test/device-matrix/run.ts`, and change only those that mean this timer.

**Interfaces, produces:** in `limits.ts`: `BRIDGE_ANSWER_GRACE_MS = 5_000` and `CONNECTOR_REQUEST_TIMEOUT_MS = BRIDGE_REQUEST_TIMEOUT_MS + BRIDGE_ANSWER_GRACE_MS`. `DEFAULT_REQUEST_TIMEOUT_MS` in `port.ts` is replaced by it.

- [ ] **Step 1: Failing tests** for a connect and a send: success at 30,500 ms resolves and the port stays open; error `timeout` at 30,500 ms rejects with the bridge's error and the port stays open; nothing until 35,000 ms rejects with the local timeout; a late error at 35,500 ms has no effect; a late success at 35,500 ms closes the port as a protocol violation. In `multi-phone.test.ts`: a code for phone B arrives while phone A's connect is answered at 30,500 ms.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `handleMessage` does not change.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(web-extension): let the bridge answer before the page gives up`.

### Task 12: Limits of the extension (tasks.md 4.2)

**Files:** Modify the files that hold a second literal of a limit: `W/src/connector/{port,protocol,lifecycle,hints}.ts`, `W/src/session/{record,frames}.ts`, `W/src/pairing/{frames,enrollment,client-machine}.ts`, `W/src/delivery/event-bounds.ts`, `W/src/trust/repository.ts`. Test `W/test/connector/limits.test.ts`, `W/test/session/limits.test.ts`, `W/test/connector/lifecycle.test.ts`, `W/test/session/{record,frames}.test.ts`.

- [ ] **Step 1: Failing test** `every protocol limit is enforced here or owned elsewhere`: reads `protocol/v1/limits.json`; `ENFORCED: Record<string, number>` maps names to imported constants (seconds are compared after conversion); `ELSEWHERE: Record<string, 'phone' | 'host'>`. The union equals all names, there is no overlap, every value is equal. `bridge_device_found_rate_max`, `bridge_device_found_per_scan_max` and the host's internal `bridge_*` queues belong to `host`. `disconnect_cleanup_max_seconds` is enforced here (`DISCONNECT_CLEANUP_MAX_MS`).
- [ ] **Step 2: Boundary tests** of design D7 for the extension.
- [ ] **Step 3: Run**, then **implement**: the enforcing code imports the constant that the test compares. No behaviour changes.
- [ ] **Step 4: Run** `npm test`, lint, typecheck. Expected: PASS. Change one value in a scratch copy of the constant and see the test name it; restore it.
- [ ] **Step 5: Commit** `refactor(web-extension): enforce the protocol limits by one set of constants`.

### Task 13: Limits of the phone (tasks.md 4.1)

**Files:** Modify `M/sharing/GattTransport.kt` and the files of `M/session`, `M/pairing`, `M/delivery`, `M/trust` whose limit is `private` or a bare number. Create `T/protocol/PhoneLimitsTest.kt`. Test `T/sharing/GattTransportTest.kt`, `T/session/PreAuthCodecTest.kt`.

**Interfaces, produces** in `GattTransport.Companion`: `MAX_CLIENTS = 8`, `MAX_INCOMPLETE_PER_PEER = 2`, `MAX_REASSEMBLY_BYTES_PER_PEER = 8_192`, `MAX_INCOMPLETE_GLOBAL = 16`, `MAX_REASSEMBLY_BYTES_GLOBAL = 65_536`, `MAX_QUEUE_MESSAGES_PER_PEER = 16`, `MAX_QUEUE_BYTES_PER_PEER = 16_384`, `MAX_QUEUE_MESSAGES_GLOBAL = 128`, `MAX_QUEUE_BYTES_GLOBAL = 131_072`, `PARTIAL_TIMEOUT_MS = 5_000L`, `MAX_FRAGMENT_INDEX = 127`, `MAX_RECORD_BYTES = 4_096`. Other limits become `internal const val` where they are.

- [ ] **Step 1: Failing test** `everyProtocolLimitIsEnforcedHereOrOwnedElsewhere`, as in Task 12, with the owner names `extension` and `host`. `disconnect_cleanup_max_seconds` maps to `SessionLimits.DISCONNECT_CLEANUP_MAX_MS`.
- [ ] **Step 2: Boundary tests:** eight peers fill reassembly to exactly 16 partials and 65,536 bytes, and the queues to exactly 128 messages and 131,072 bytes; the test name says that the global values cannot be passed on their own. Partial kept at 4,999 ms, dropped at 5,000 ms. Transaction id goes from 65,535 to 1. A first frame of 4,096 bytes is accepted, 4,097 refused.
- [ ] **Step 3: Run**, **implement**, **run** `T/sharing`, `T/session`, `T/pairing`, `T/delivery`, `T/trust`, `T/protocol`. Expected: PASS, no behaviour change.
- [ ] **Step 4: Commit** `refactor(android): name every protocol limit and test it against the contract`.

### Task 14: Limits of the host, memory of the crypto core (tasks.md 4.3, 6.1)

**Files:** Modify `native-bridge/host/src/fragment.rs`, `native-bridge/host/tests/core.rs`, `rust/veles-crypto/src/spake2.rs`.

- [ ] **Step 1: Failing tests, host:** the limits test in `tests/core.rs` covers every name with `ENFORCED` or `ELSEWHERE`, as in Task 12; `the_1025th_device_of_a_scan_is_not_reported` (1,024 different devices over enough virtual seconds are reported, one more is not); `the_65th_device_in_a_second_is_not_reported` and it is reported in the next second when it is seen again. The first replaces the test near line 760, which does not reach its limit; the second is new. The capacity test near line 917 stays.
- [ ] **Step 2: Implement:** the private constants at `fragment.rs:184` become `pub const`; values stay.
- [ ] **Step 3: Failing test, crypto core** in the test module of `spake2.rs`: `the_transcript_never_moves`: the transcript function returns a buffer whose capacity equals the capacity computed before the first write, for the longest inputs that the function takes.
- [ ] **Step 4: Implement:** `Vec::with_capacity` with the exact sum of the lengths and their prefixes; `scalar()` wipes its copy with the wiping type or function that the file uses already. If the present code reaches a stated capacity already, keep it and add only the test.
- [ ] **Step 5: Run** `cargo test --locked` in the host, `./gradlew bridgeHostLint rustTest rustLint`. Expected: PASS.
- [ ] **Step 6: Commit** `test(native-host): prove the discovery and reassembly limits` and `fix(rust): keep the pairing transcript in one buffer`.

### Task 15: Campaign of the crypto core and the host's driver in CI (tasks.md 5.3, 5.4)

**Files:** Modify `rust/veles-crypto/src/api_tests.rs`, `build.gradle.kts`, `.github/workflows/check-native-host.yml`, `native-bridge/host/scripts/test_build_contract.py`, `verify/test/workflow-contracts.test.mjs`, `scripts/verify-commands.json` where it lists `bridgeHostTest`, `docs/ci.md` (the row of the Linux test job) and the task table in `docs/reproducible-builds.md`.

- [ ] **Step 1: Crypto campaign** `changed_exchanges_never_give_a_key`: seed `0x5645_4C45_5301`, a small xorshift generator in the test module, live handles for both roles. For each run change one of: peer point (bit flip, truncation, extension, point of another run), confirmation, context, role, handle, order of the commands. Assert: an error byte from the documented set or a valid answer, no panic, `finish` never gives the peer's key after a change, and no handle stays open at the end. 300 exchanges and 20,000 random command buffers, times `VELES_CAMPAIGN_RUNS` (default 1). It prints `campaign <name> seed=<seed> runs=<executed>` at the end.
- [ ] **Step 2: Run** `./gradlew rustTest`. Expected: PASS in under 10 s for the new test; else lower the exchange count and write the number here. A failure is a defect: fix it test-first.
- [ ] **Step 3: Gradle task** `bridgeHostFuzzSmoke` next to `bridgeHostTest`: builds `native-bridge/host/fuzz` with `--locked --release` into `build/native-bridge/host/fuzz-target` and runs `smoke --target strict_envelope --seed 1 --execs 20000`, `fragment_stream` the same, `core_sequence --execs 10000`. A finding fails the task.
- [ ] **Step 4: CI:** the Linux test job runs `./gradlew bridgeHostTest bridgeHostFuzzSmoke`. Update the pinned strings and task lists of both contract tests.
- [ ] **Step 5: Run** `./gradlew bridgeHostFuzzSmoke`, `python3 native-bridge/host/scripts/test_build_contract.py`, `node --test verify/test/workflow-contracts.test.mjs`, `./gradlew scriptsTest`. Expected: PASS.
- [ ] **Step 6: Commit** `test(rust): change live pairing exchanges with a fixed seed` and `ci(native-host): run the seeded parser driver`.

### Task 16: Campaigns of the phone (tasks.md 5.1)

**Files:** Modify `android/app/build.gradle.kts`: `VELES_CAMPAIGN_RUNS` becomes an input of every `Test` task (`inputs.property("velesCampaignRuns", providers.environmentVariable("VELES_CAMPAIGN_RUNS").orElse("1"))`), else Gradle calls a long run up to date. Create `T/common/SeededInput.kt`, `T/sharing/FragmentCampaignTest.kt`, `T/session/SessionCampaignTest.kt`, `T/pairing/PairingCampaignTest.kt`, `T/delivery/DeliveryCampaignTest.kt`.

**Interfaces, produces:** `class SeededInput(seed: Long)` on `java.util.Random` with `bytes(max: Int): ByteArray`, `int(bound: Int): Int`, `mutate(valid: ByteArray): ByteArray` (bit flip, cut, extend, repeat, changed length or counter field, swap of two parts). `inline fun campaign(name: String, seed: Long, runs: Int, body: (SeededInput, Int) -> Unit)`: multiplies `runs` by `VELES_CAMPAIGN_RUNS`, prints one line `campaign <name> seed=<seed> runs=<executed>` at the end, and on any failure throws an `AssertionError` with name, seed, run and the last input as hex. `val campaignTimeout: Duration` is 60 s times `VELES_CAMPAIGN_RUNS`; each suspending campaign test runs in `runTest(timeout = campaignTimeout)`.

- [ ] **Step 1: Test of the helper:** the same seed gives the same inputs; a failing body names seed, run and input.
- [ ] **Step 2: Decoders,** 20,000 runs each: `GattTransport` receive (limits never exceeded, only its documented results), `PreAuthCodec`, `ReconnectHello`, `SignatureFrame`, `RecordCodec.open`, `PairingFrames.decode`, `EnrollmentRecords.decode`, `OtpRecordCodec`. Allowed: a value, or the one reject type of that decoder.
- [ ] **Step 3: State machines,** 2,000 runs each: `PhoneSessionEngine` with the peer of `T/session/TestPeers.kt`, `PhonePairingMachine` with the client side of `PairingTestBase`. One message of a valid exchange is changed, repeated or moved. Assert the rules of `specs/hostile-input-campaigns`: the exchange is not completed by the changed message, trust data as the spec says, keys erased after a terminal result, a further input gives nothing.
- [ ] **Step 4: JNI,** 300 runs: random and changed command buffers through the real library in the way `T/pairing/PairingCryptoVectorsTest.kt` loads it. Only results or `PairingCoreException`.
- [ ] **Step 5: Run** the classes. Expected: PASS, each under 10 s; otherwise lower the count and record it here. A finding is a defect: add a small test for it, then fix it.
- [ ] **Step 6: Commit** `test(android): attack decoders and sessions with seeded input`.

### Task 17: Campaigns of the extension (tasks.md 5.2)

**Files:** Create `W/test/campaign/seeded.ts`, `W/test/campaign/{decoders,sessions,pairing,stored-data}.test.ts`. Modify `W/package.json`.

**Interfaces, produces:** `class SeededInput(seed: number)` (mulberry32) and `campaign(name, seed, runs, body)`, with the same functions, end line and failure text as in Task 16. Each campaign test sets its Vitest timeout to 30 s times `VELES_CAMPAIGN_RUNS`; the default is 5 s.

- [ ] **Step 1: Test of the helper,** as in Task 16.
- [ ] **Step 2: Decoders,** 20,000 runs each, random and changed: bridge messages (`src/connector/protocol.ts`), first messages, `openRecord`, pairing frames, enrollment records, event bodies. Stored data: trust, history, address hints and the copy setting give a value or the documented empty or failed state, never another exception.
- [ ] **Step 3: State machines,** 300 runs each: `ReconnectEngine` with `test/session/phone-side.ts`, `ClientMachine` with `test/pairing/enrollment-harness.ts`; the assertions of Task 16, with the changed last acknowledgement as its own case.
- [ ] **Step 4: WASM,** 200 runs through `PairingExecution` with the generated package.
- [ ] **Step 5: Run** `npm test`. Expected: PASS, each file under 10 s, else lower and record the count here.
- [ ] **Step 6: Commit** `test(web-extension): attack decoders and sessions with seeded input`.

### Task 18: Shared malformed examples and deferred scenarios (tasks.md 5.5, 5.6)

**Files:** Create `T/protocol/EncodingFixturesTest.kt`, `W/test/session/encoding-fixtures.test.ts`. Modify `protocol/conformance/otp-09-scenarios.json`, `T/session/ScenarioConformanceTest.kt`, `W/test/session/scenarios.test.ts`, `protocol/checks/state.test.mjs` when it checks the form, `W/package.json`.

- [ ] **Step 1: Failing tests:** each side has a map from `layout` to its product decoder and a map `NOT_DECODED: layout -> reason`. Every row of `encoding.json` that expects a reject must be refused by the decoder; every valid row must decode. A layout in neither map fails. Protected bodies go to their body decoder, not through encryption.
- [ ] **Step 2: Implement** the maps. A row that a product decoder accepts against the fixture is a defect: fix the decoder test-first.
- [ ] **Step 3: Scenarios:** the three `deferred:OTP-13/14` entries become `{"delivery": {"kotlin": "<Class>#<test>", "typescript": "<file>#<test>"}}`:
  - `st-rec-blocked-pull-vs-empty-history`: `OtpPullHandlerTest#blocked` and `pull.test.ts`, "blocked keeps older events".
  - `st-rec-policy-response-flag-settles-pull` and `st-neg-policy-notice-does-not-settle-pull`: `pull.test.ts`, "a notice without the response flag settles nothing", and on the phone the test in `OtpPullHandlerTest` or `PushSessionTest` that checks the response flag of the answer or the notice. Read the scenario's steps first. Where no named test shows the whole scenario, write one with the scenario id in its name.
- [ ] **Step 4: Checks:** both conformance tests accept `delivery`, refuse every `deferred:` that no later inventory overrides, and check that the named test exists in the named file of their side. The tests that print or require deferred entries go away.
- [ ] **Step 5: Run** both test files, both conformance tests and `./gradlew protocolCheck`. Expected: PASS; a trial rename of a test fails the check (restore it).
- [ ] **Step 6: Commit** `test(protocol): run the shared malformed examples through the products`.

### Task 19: Harness follow-ups (tasks.md 7.1 to 7.5)

**Files,** in `native-bridge/feasibility/scripts/`: modify `strict_background_finalize.py`, `m6_phone_clock_adjudication.py`, `test_strict_background_finalize.py`, `test_m6_phone_clock_adjudication.py`, `test_scenario_matrix.py`; create `evaluator-hashes.json`, `test_evaluator_hashes.py`. Modify `.github/workflows/check-tooling.yml`, `.github/components.json`, `verify/test/workflow-contracts.test.mjs`.

- [ ] **Step 1: Provenance.** Failing test `test_untracked_copy_in_a_foreign_repository_has_no_revision`: `git init` in a temporary folder with one commit, copy the evaluator files into it untracked: `git_revision` and `evaluator_files_dirty` are null, the hashes are there. Implement: ask `git ls-files --error-unmatch -- <files>` first. The present tests for a clean and a dirty checkout still pass.
- [ ] **Step 2: Hash record.** `evaluator-hashes.json`: per evaluator file `recorded` (hash in the committed re-evaluations), `current`, `reason`. The test compares `current` with the file, `recorded` with the committed `*-reevaluated-at-head.json`, and needs a reason when they differ. Find the reason of today's two differences with `git log -- <file>`; do not change any adjudication.
- [ ] **Step 3: Two-computer analysis.** Read the fields that the committed capture has for clean, final and truncated. Failing tests for each refusal with a `ValueError` whose text names it: not clean, not final, truncated, unsuccessful status, API call without callback, no disconnect. The committed capture gives the recorded numbers as before.
- [ ] **Step 4: Fake launcher.** `_launch_fake_via_interpreter` counts wrapped starts; `run_case` asserts at least one.
- [ ] **Step 5: CI.** One step in `check-tooling.yml` in that folder: `python3 -m unittest test_strict_background_finalize test_evaluator_hashes test_m6_phone_clock_adjudication test_scenario_matrix`. `native-bridge/feasibility/scripts/` joins the `ci-paths` of `tooling`. Update the workflow contract test and the component map test.
- [ ] **Step 6: Run** that command, `./gradlew scriptsTest`, `node --test verify/test/workflow-contracts.test.mjs`. Expected: PASS.
- [ ] **Step 7: Commit** `chore(tooling): tie the recorded evaluators to their results`.

### Task 20: `DELIVERY_TIMES` and `DROP_IDENTITY_KEY` (tasks.md 8.1)

**Files:** Modify `M/delivery/DesktopDeliveryCoordinator.kt`, `M/delivery/OtpEventBuffer.kt`, `android/app/src/debug/java/me/nagaev/veles/debugprobe/DeliveryDebugReceiver.kt`, the debug manifest, the release guard's string list in `android/app/build.gradle.kts` when the prefix does not cover it. Test `T/delivery/DesktopDeliveryCoordinatorTest.kt` and the test of `DeliveryCommands`.

**Interfaces, produces:** `internal data class BufferedEventTime(val idPrefix: String, val receivedAtMillis: Long, val expiresAtMillis: Long)`; `internal fun bufferedTimes(): List<BufferedEventTime>` in the coordinator, which purges first. Output line: `times wall=<ms> elapsed=<ms> policy=<name> interactive=<bool> unlocked=<bool> events=<prefix>:<received>:<expires>,...`.

- [ ] **Step 1: Failing tests:** the times of a blocked event with an injected clock (expiry is arrival plus 600,000); an expired event is not listed; the line holds no code, merchant or amount. `DROP_IDENTITY_KEY` deletes the alias of `AndroidIdentityKeyStore` (made `internal`) and answers `identity key dropped` or `identity key missing`; an instrumented test beside `AndroidTrustTest` shows that the trust data is then unusable and is not created anew.
- [ ] **Step 2: Implement, run** the classes and the release guard as `check-android.yml` runs it. Expected: PASS.
- [ ] **Step 3: Commit** `chore(android): add shell commands for the Gate C runs`.

### Task 21: Timing tool (tasks.md 8.2)

**Files:** Create `docs/checks/gate_c_timing.py`, `docs/checks/test_gate_c_timing.py`. Model: `gate_b_timing.py`.

**Interfaces, produces:** `judge(run: dict) -> list[str]` (empty means pass) and `main(argv)`: exit 0 or 1. Input, all in phone monotonic milliseconds: `start`, `states: [{at, unlocked}]`, `event: {received, expires}`, `pulls: [{at, result}]` with result `blocked`, `event` or `empty`, `pushes: [{at}]`, `unlock`, `retrieved`, `gone: {phone, page}`.

- [ ] **Step 1: Failing tests:** a good run (event 20 min, blocked pull 22 min, unlock 24 min, retrieval 24.5 min, gone after 30 min); one failing run per rule of the spec: unlocked state before the unlock, a gap of more than 90 s between states, event at 18:59 or 21:01, no blocked pull between event and unlock, a push before the retrieval, retrieval before the unlock, retrieval after the expiry, lifetime not 600 s, not gone, a missing field.
- [ ] **Step 2: Implement, run** the tests and `python3 docs/checks/check_offline.py --root .`, **commit** `chore(docs): judge the locked phone run`.

### Task 22: Leak scan (tasks.md 8.3)

**Files:** Create `docs/checks/leak_scan.py`, `docs/checks/test_leak_scan.py`. Modify `docs/checks/check_offline.py` and `docs/checks/test_check_offline.py`: `STDLIB_ALLOWED` also gets `base64`, `gzip`, `hashlib`, `tarfile`, `zipfile` and `zlib`, as far as Tasks 22 and 23 import them; none opens a connection.

**Interfaces, produces:** `forms(value: str) -> dict[str, list[bytes]]` (`utf-8`, `utf-16-le`, `utf-16-be`, `hex` in both cases, `base64` at the three offsets without the edge characters that depend on the neighbours); `scan(secrets, paths) -> list[Hit(path, form, index)]`; exit 1 on a hit, on a missing or empty capture, on a secret shorter than 4 characters, and on an unreadable file. Gzip, zip, tar and Android backup archives are opened and searched too. The output names the secret by its index only.

- [ ] **Step 1: Failing tests:** each form is found in a binary file and inside a zip and a gzip; a clean folder passes; missing and empty captures fail; the output does not contain the value.
- [ ] **Step 2: Implement, run** the tests and the offline guard, **commit** `chore(docs): search captures for the codes of a run`.

### Task 23: Matrix and validator (tasks.md 8.4)

**Files:** Create `docs/gate-c/matrix.json`, `docs/checks/check_gate_c_matrix.py`, `docs/checks/test_check_gate_c_matrix.py`. Model: `check_gate_b_matrix.py`.

**Interfaces, produces:** `validate(matrix: dict, root: str) -> list[str]` (with `os.path`; the offline guard refuses `pathlib`), `REQUIRED_ROWS: dict[str, str]` (row id to case), `main(argv)`. Statuses and proof by design D11.

Required rows. `P` is `phone`, `W` and `M` are `windows` and `macos` (one row each), `A` is automated:

| Area | Row ids |
|---|---|
| Locked phone | `P.locked-default-policy` |
| Lifecycle, phone | `P.permission-revoked-in-session`, `P.process-ended-in-session`, `P.force-stop`, `P.task-removed`, `P.bluetooth-off-in-pull`, `P.bluetooth-off-in-push`, `P.stop-during-start`, `P.restoration`, `P.ninth-client`, `P.key-loss`, `P.damaged-trust-store`, `P.revoked-peer`, `P.reboot` |
| Local notification | `A.clipboard-fails`, `P.notifications-blocked`, `P.local-otp-with-sharing-failed` |
| Computers | for `W` and `M`: `bluetooth-off-scanning`, `bluetooth-off-connected`, `adapter-unavailable`, `service-held`, `bluetooth-permission-denied` (`M` only), `port-closed`, `truncated-input`, `page-ended`, `worker-restarted`, `browser-ended`, `bridge-ended`, `bridge-removed`, `bridge-replaced`, `connect-to-absent-phone`, `stale-address`, `ambiguous-address`, `damaged-trust-store`, `last-output-byte`, `no-expired-code-after-restart` |
| Delivery and copy | for `W` and `M`: `pull-push-reconnect`, `manual-copy`, `automatic-copy`, `copy-fails-visibly` |
| Regression | for `W` and `M`: `regression-pass`, `two-phones-one-fails`; `P.two-computers-one-fails` |
| Leaks | `P.log`, `P.app-data`, `P.backup`, `W.bridge-output`, `M.bridge-output`, `W.page-and-worker-console`, `M.page-and-worker-console`, `W.browser-storage`, `M.browser-storage`, `A.sync-storage`, `A.content-scripts`, `A.release-files` |
| Automated | `A.answer-at-time-limit` (the tests of Task 11 and the host's request timeout test in `tests/core.rs`), `A.buffer-expiry-deduplication` (`OtpEventBufferTest`, `DesktopDeliveryCoordinatorTest`), `A.delivery-policies` (`DeliveryPolicyTest`, `DesktopDeliveryCoordinatorTest`), `A.incomplete-record-deletion`, `A.campaign-phone`, `A.campaign-extension`, `A.campaign-host`, `A.campaign-crypto-core`, `A.limits`, `A.malformed-examples`, `A.replay-reorder-counter`, `A.queue-pressure`, `A.key-erasure-in-time`, `A.revoke-in-window`, `A.harness-follow-ups` |
| Taken over | one row per item of #120 (`T.120-…`) from `docs/evidence/otp06-hardening`, one per item of the #127 ledger that is not in this table (`T.127-…`), `T.101-multi-peer-isolation`, and the controlled-callback cases M3 and M4 (`T.callback-duplicate`, `T.callback-order`) |

- [ ] **Step 1: Failing tests:** one per rule: missing row, unknown status or field, missing proof per status, missing path, missing checksum file, wrong checksum, address in a text file of `docs/evidence/gate-c`, an exception without quote, date and place, `ACCEPTED` with a `NOT RUN` or `FAIL` row, `ACCEPTED` or `REJECTED` without the owner's words, a complete matrix with `OPEN` passes, a result marked simulated is refused as `PASS`. The committed matrix is valid.
- [ ] **Step 2: Implement** the validator. It has no option that writes.
- [ ] **Step 3: Fill the matrix.** `REUSED` only when the code of the case did not change after its commit, or when a regression row covers it. A cited older folder without `SHA256SUMS`, such as `docs/evidence/otp-257-radio-off`, gets one in this commit; its raw records do not change. The owner's exceptions: `M.bluetooth-permission-denied`, `W.adapter-unavailable`, `M.ambiguous-address` (2026-12-27, `brainstorm.md`); `M.adapter-unavailable`, `M.service-held` (2026-12-26, row 2.1 of the #127 ledger); `last-output-byte` on both (2026-12-26, rows 3.3). Reboot cases: `EXCEPTION` with the owner's words "All, but no reboot (Recommended)". Every other physical row starts as `NOT RUN`. An id with no evidence and no planned run in Tasks 29 to 32 is a question to the owner, not an own exception.
- [ ] **Step 4: Run** the docs tests, the offline guard and the validator. Expected: PASS, decision `OPEN`.
- [ ] **Step 5: Commit** `chore(docs): add the Gate C evidence matrix`.

### Task 24: Runbook and site pages (tasks.md 8.5)

**Files:** Create `docs/otp-20-gate-c-runbook.md`, `docs/dev/specs/{gate-c-evidence-matrix,hostile-input-campaigns,protocol-limit-conformance,local-otp-notification,sensitive-data-containment}.mdx`. Modify `docs.json`, `docs/otp-19-multi-peer.md` (its known limits, when a behaviour changed), `docs/otp-11-debug-controls.md` or the document that lists the delivery debug commands.

- [ ] **Step 1: Runbook:** one section per physical row or group with preparation, commands, expected result, what to record, and restoring. It has the exact steps of design D12, the start of the raw record files, the rules for the shared devices, and the macOS launch rule of `.agents/rules/native-bridge-test-app-tcc.md`. It states what the runs do not show: secure lock, reboot, battery operation, signed release.
- [ ] **Step 2: Pages** in the form of `docs/dev/specs/gate-b-evidence-matrix.mdx`.
- [ ] **Step 3: Run** the docs checks of `docs/documentation-site.md` and `python3 docs/checks/check_offline.py --root .`. Expected: PASS.
- [ ] **Step 4: Commit** `docs(docs): add the Gate C runbook`.

### Task 25: Review of the code so far

- [ ] Run `git diff --stat $(git merge-base origin/master HEAD)`, compare each spec requirement with its test, and fill gaps. Every changed product file is named in a matrix row or an automated test.

### Task 26: Automated proof (tasks.md 9.1)

- [ ] Run every check that `scripts/verify-commands.json` lists for the touched nodes, independent ones at the same time: Android lint, unit tests, release guard, and `connectedDebugAndroidTest` on the emulator; extension format, lint, typecheck, tests, build, bundle test, browser tests; host lint, test, campaign; crypto core tests and lint; protocol check; docs and tooling tests; `openspec validate --all`; complexity check.
- [ ] Commit everything, then `node .agents/harness/verify-gate/cli.mjs run task-end`. Expected: pass for `HEAD`.

### Task 27: Long campaign run (tasks.md 9.2)

- [ ] `VELES_CAMPAIGN_RUNS=20` for the phone, the extension and the crypto core, and `--execs 1000000` for each host target, on this computer, in the background. For the crypto core run `cargo test --locked changed_exchanges -- --nocapture` in `rust/`, since the Gradle task hides the output of a passing test. The proof is the printed `campaign … runs=` lines with twenty times the normal count, not the exit code. Record seeds, counts, commit and results in `docs/evidence/gate-c/<commit>/campaigns.md`. A finding is fixed test-first and the run starts again.

### Task 28: Freeze (tasks.md 10.1)

- [ ] Name the commit. Build the debug APK, the extension (`npm run build`) and both hosts from it by `BUILD.md`; the Mac host by `native-bridge/host/scripts/macos-test-bundle.sh`. A missing key or certificate is a stop.
- [ ] `ListAgents`, and agree on the devices with every thread that uses them. `homepc ensure`, `homepc --host mac status`. Hold a lease for the runs.
- [ ] Record what must be restored: app versions, grants, listener access, the `RECEIVE_SENSITIVE_NOTIFICATIONS` app-op, screen settings, backup transport, Bluetooth state, native host registration. Hashes and versions go into `docs/evidence/gate-c/<commit>/manifest.json`.

After this task only evidence, matrix, runbook and planning files change. A product fix goes back to Task 26 and makes a new frozen commit; rows whose code it touches run again. When `master` moves, update the branch and run `git diff --stat <frozen> HEAD -- android web-extension rust native-bridge protocol`: product code that changed is treated in the same way, and the manifest names both commits.

### Task 29: Locked phone run (tasks.md 11.1)

- [ ] Follow design D12 on the NE2215 with the default policy untouched. Keep raw logs outside the repository until they are scanned.
- [ ] `python3 -I docs/checks/gate_c_timing.py <run.json>`. Expected: exit 0. A failed run is kept as `FAIL` and explained before it is repeated.

### Task 30: New phone cases (tasks.md 11.2)

- [ ] Run the `P.*` rows of the areas "Lifecycle, phone" and "Local notification", except those reused. Revoke with `pm revoke`, end the process with `am crash` or `am kill`, use `OCCUPY_SLOTS` for the ninth client, `DROP_IDENTITY_KEY` for the key loss, and for the damaged store stop the app and overwrite the trust database and delete its `-wal` and `-shm` files with `run-as`; check that the app reports the store as unusable before the case is judged. Delete the debug app's pairing data afterwards and pair again. In each: keys and session end, no code is lost locally, recovery as the documents say, and the next session has a new session id.

### Task 31: New computer cases (tasks.md 11.3)

- [ ] Run the rows without evidence on Windows and on macOS with the device matrix (`npm run device-matrix -- <case.json> <out>`) and its driver. For `connect-to-absent-phone` turn sharing off on the phone after it was found (never switch the phone off); after about 20 s the page shows the bridge's error, and a second phone stays connected. For `damaged-trust-store` overwrite the stored trust record with a script in the extension's page over the debugging connection of the test profile; read it back, then reload the page.

### Task 32: Regression, backup and leaks (tasks.md 11.4, 11.5)

- [ ] One regression pass per computer by design D13, two phones on both.
- [ ] The backup check of design D12 on the OnePlus 6T. `bmgr` is set back afterwards.
- [ ] `leak_scan.py` over all captures of Tasks 29 to 32. Expected: exit 0. A hit is a defect and a stop for publishing that capture.

### Task 33: Restore, evidence, adjudication (tasks.md 11.6, 12.1, 12.2)

- [ ] Restore the recorded state and check it. Tell the threads that wait for a device. Then `homepc session end` for each computer, only when no other thread uses it.
- [ ] Reduce the raw records to what the rows need, remove forbidden data, write `SHA256SUMS`, set the rows, run the validator.
- [ ] Start a separate agent that ran no case. Give it the raw records, the runbook, the specs and the matrix, not your conclusions. Its report is `docs/evidence/gate-c/<commit>/adjudication.md`. Correct every row that it does not confirm.
- [ ] Commit `test(docs): record the Gate C evidence`.

### Task 34: The owner's decision (tasks.md 13.1)

- [ ] Ask in the task's thread, as `task-run` says: accept or reject Gate C. List the counts per status, every `FAIL`, `REUSED` and `EXCEPTION` row, what is not shown, the commit, and that Gate B's matrix is still open with all rows `NOT RUN`. Recommend by the evidence.
- [ ] Record the words, date and place in `docs/gate-c/matrix.json` and in `brainstorm.md`. On a rejection or no answer the decision stays as it is and the pull request does not merge.
- [ ] The pull request lists: what changed for users, the review records, the deletion of incomplete records (design D6a), the bugs left out, the matrix and the limits of the evidence. It closes the issue. Name the open issues that this one was the last to block.
