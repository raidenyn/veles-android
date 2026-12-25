Planning: detailed

# Android Sharing Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the six sharing functions above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into private functions of the same class and file. The locks, the threads and the order of effects stay as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `bb12b24` and is kept in `patches/`.

**Tech Stack:** Kotlin, Android GATT server API, coroutines, JUnit 4 with Robolectric and MockK, detekt, Spotless.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- detekt: at most 4 returns, 7 parameters and 140 columns.
- Every call that writes debug evidence stays behind `BuildConfig.DEBUG`.
- Never regenerate, replace or commit a signing key.
- Run commands from the repository root unless a step names `android/`.

## Review Focus

No test covered the first four cases before; Task 1 pins them. The fifth has unit tests already
(`tickSendsHeartbeatWithoutInbound` and `tickFiresIdleTeardownWithoutInbound` in `SessionHostTest`), and the phone run of
Task 5 confirms it.

- The computer turns notifications off: it gets a success response and the link ends.
- The computer enables notifications twice, or writes an unknown value: the link stays, and the unknown value is refused.
- Android reports a failure for the fragment in flight: the record is reported failed and the link ends.
- A fragment that was queued before a reconnect: it is dropped, and the new link still receives its own record.
- A connection without traffic for five minutes: the ticks keep it usable.

## Order and intermediate states

Task 1 changes tests only, and they pass on the unsplit code. Tasks 2 and 3 each take their own functions off the
baseline in the same commit, because the check fails when the baseline and the code disagree. After every task the
branch builds and all checks pass. Tasks 4 and 5 change no code unless they find a fault.

To apply a patch, run `git apply openspec/changes/pay-down-android-sharing-complexity/patches/<name>`. When one does
not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of
`design.md`, and list that in the pull request.

---

### Task 1 (tasks.md 1.1): Characterization tests

**Files:**
- Test: `android/app/src/test/java/me/nagaev/veles/sharing/SharingGattServerTest.kt`
- Patch: `patches/1-characterization-tests.patch`

**Interfaces:**
- Produces: the test helper `writeCccd(device: BluetoothDevice, requestId: Int, value: ByteArray, responseNeeded: Boolean = true)`.

- [ ] **Step 1: Apply the patch.** It adds these tests:

| Test | Asserts |
|---|---|
| `disablingNotificationsAnswersAndEndsTheLink` | one `cancelConnection`, then one `GATT_SUCCESS` response, every connection reported as ended |
| `repeatedEnableAndUnknownCccdValuesLeaveTheLinkAlone` | no `cancelConnection`; no response where none is needed; `GATT_REQUEST_NOT_SUPPORTED` for the unknown value |
| `failedCallbackOfTheLiveFragmentFailsItsRecordAndTheLink` | completion `5L to false`, the generation ended, one `cancelConnection`; the next link sends at once and completes `6L to true` |
| `fragmentQueuedForAnEndedGenerationNeverReachesTheNextOne` | no record and one `stale_generation` event; then the new generation receives its own record |

- [ ] **Step 2: Run them on the unsplit code.** From `android/`: `./gradlew :app:testDebugUnitTest --tests '*SharingGattServerTest'`. Expected: PASS. They describe today's behaviour, so a failure means that the test is wrong.
- [ ] **Step 3: Commit** `test(android): pin the sharing GATT callback branches`.

### Task 2 (tasks.md 2.1): Split the GATT server callbacks

**Files:**
- Modify: `android/app/src/main/java/me/nagaev/veles/sharing/SharingGattServer.kt`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-gatt-server.patch`

**Interfaces:**
- Produces, all private in `SharingGattServer`:

| Function or type | Taken from |
|---|---|
| `admitLink(device: BluetoothDevice)` | `onConnectionStateChange` |
| `isRecordWrite(characteristic: BluetoothGattCharacteristic, preparedWrite: Boolean, responseNeeded: Boolean, offset: Int): Boolean` | `onCharacteristicWriteRequest` |
| `rejectFragment(device: BluetoothDevice, requestId: Int, responseNeeded: Boolean, copy: ByteArray)` | same |
| `receiveFragment(id: String, arrival: ConnectionGeneration?, copy: ByteArray, admission: RecordAdmission): Boolean` | same |
| `delegateRecord(arrival: ConnectionGeneration, record: ByteArray, admission: RecordAdmission): Boolean` | same |
| `reportFragment(id: String, kind: String, label: String, value: ByteArray)` | same |
| `reportFragmentReceived(id: String, value: ByteArray)` | same |
| `applySubscription(id: String, value: ByteArray)` | `onDescriptorWriteRequest` |
| `sealed interface NotificationOutcome` with `Owed(inQuarantine: Boolean)`, `Ignored`, `Failed`, `Acknowledged(completed: PendingSend?)` | `onNotificationSentOnMain` |
| `resolveNotificationLocked(id: String, status: Int, flight: Flight?, now: Long): NotificationOutcome` | same |
| `resolveFlightLocked(id: String, status: Int, flight: Flight): NotificationOutcome` | same |

- [ ] **Step 1: Apply the patch** and compare it with each rule under "Decisions" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the four `SharingGattServer.kt` lines.
- [ ] **Step 3: Test, at the same time.** From `android/`: `./gradlew :app:testDebugUnitTest --tests 'me.nagaev.veles.sharing.*' :app:detekt spotlessCheck --continue`. From the root: `python3 -I verify/complexity/cli.py check --full`. Expected: BUILD SUCCESSFUL with 305 tests, and `complexity: PASS`.
- [ ] **Step 4: Commit** both files: `refactor(android): split the sharing GATT server callbacks`.

### Task 3 (tasks.md 2.2): Split the frame parser and the session step

**Files:**
- Modify: `android/app/src/main/java/me/nagaev/veles/sharing/GattTransport.kt`, `android/app/src/main/java/me/nagaev/veles/sharing/SessionHost.kt`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-transport-and-host.patch`

**Interfaces:**
- Produces, private in `GattTransport`: `openPartial(id: String, peer: Peer, transaction: Int, length: Int): Received?`. Null means that the partial is open; a value is the refusal that `receive` returns.
- Produces, private in `SessionHost`, each called with `live.mutex` held: `suspend inboundLocked(live: Live, record: OwnedRecord)`, `suspend completionLocked(live: Live, step: Step.Completion)`, `suspend tickLocked(live: Live)`.

- [ ] **Step 1: Apply the patch** and compare it with the rules "Frame checks" and "Session steps" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the `GattTransport.receive` and `SessionHost.handleStep` lines.
- [ ] **Step 3: Test** with the commands of Task 2, Step 3. Expected: the same result.
- [ ] **Step 4: Commit** the three files: `refactor(android): split the sharing frame parser and session step`.

### Task 4 (tasks.md 3.1): Checks

- [ ] **Step 1: Run**, the first two at the same time and the third after the second, because both use the build folder of `android/`:
  1. from the root `python3 -I verify/complexity/cli.py check --full`; expected `complexity: PASS`;
  2. from `android/` `./gradlew testDebugUnitTest detekt spotlessCheck lintDebug --continue`; expected BUILD SUCCESSFUL;
  3. from `android/` `./gradlew :app:assembleRelease :app:releaseHookGuard`; expected BUILD SUCCESSFUL, which shows that no debug hook reached the release build.
- [ ] **Step 2: Check the baseline.** `grep 'src/main/java/me/nagaev/veles/sharing/' verify/complexity/baseline.tsv` prints nothing. The two `src/androidTest` lines of the package stay (#221).

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.

### Task 5 (tasks.md 3.2): Phone and Chrome on Windows

Load the `homepc` skill first and run `homepc ensure`. Use the NE2215, because it has a lock screen. When the phone or the computer cannot be reached, ask the owner as `task-run`'s Park says; never report the run as done.

- [ ] **Step 1: Prepare** the phone and Chrome as Task 12, Steps 1 and 2, of `openspec/changes/archive/2026-12-24-otp-14-protected-pull/plan.md` says, including the certificate comparison. Build this commit and prepare only the NE2215. Raise its screen timeout for the run, because the default delivery policy holds a code back while the phone is locked. On a signer mismatch stop and ask. Never write a pairing code, key or installation id into a record.
- [ ] **Step 2: Run the scenarios**, posting test notifications with a new six-digit code each time, the phone unlocked and its display on:

| Scenario | Expected | Split code it runs |
|---|---|---|
| Pair the computer and connect | the page shows the phone as connected | link admission, subscription, frame parser, inbound step |
| One OTP while connected | the page shows the code without a click | fragments out, notification callbacks, completion step |
| Three OTPs in quick order | three lines, one per code | several records in the send queue |
| Press `Refresh codes` | still one line per code | request in, answer out |
| No traffic for five minutes, then one OTP | the code arrives | tick step |
| Close the connector tab, open it, connect | the session returns, and a new OTP arrives | link end, new generation |
| Turn the phone's Bluetooth off and on, start sharing, connect | a new OTP arrives | link loss, stale callbacks |
| Remove the computer on the phone, then one OTP | the removal completes and nothing arrives | ordered close after the last send |

- [ ] **Step 3: Read the log** of the app's processes for the whole run. Expected: no crash and no exception from `me.nagaev.veles.sharing`.
- [ ] **Step 4: Restore** the phone's settings, the screen timeout included, and its listener access, remove the test pairing on both sides, stop sharing and run `homepc session end`. Record the commit, phone, Android, Windows and Chrome versions and each result for the pull request.

## Pull request

The title is `refactor(android): pay down the sharing complexity`. The body holds `Closes raidenyn/veles-android#214`, the scores before and after, the device run and the entries under "Decided without you" in `brainstorm.md`.
