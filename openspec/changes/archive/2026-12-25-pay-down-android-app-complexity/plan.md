Planning: detailed

# Android App Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 13 Android functions above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split inside its own file, by the rules under "Decisions" in `design.md`. The code was written and measured in a scratch clone at `af73de2` and is kept in `patches/`.

**Tech Stack:** Kotlin, Jetpack Compose, coroutines, JUnit 4 with Robolectric and MockK, detekt, Spotless.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change and no changed assertion.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- detekt: at most 4 returns, 7 parameters and 140 columns.
- Never regenerate, replace or commit a signing key. Never uninstall an app or clear its data on a phone.
- Never write a pairing code, key or installation id into a record.
- Run commands from the repository root unless a step names `android/`.

## Review Focus

- The card's list of other options is open and a check runs: the list is open again after it. Task 7 checks it.
- The debug screen shows several children per section: spacing and order are as before. Task 7 checks it.
- Sharing is switched on without the Bluetooth permission: Android asks, and sharing starts only after the grant. Task 7 checks it.
- A record type that the session class does not allow, in either direction: the session ends in the `authorization` stage, or the send is refused. `ScenarioConformanceTest` and the engine's tests cover it.
- One unusable bank config among good ones: the good ones still find codes. `HandlerChainReloaderTest` covers it.

## Order and intermediate states

Tasks 1 to 4 touch different files, apart from the baseline, so each patch applies alone. Each takes its own entries off the
baseline in the same commit, because the check fails when the baseline and the code disagree. After every task the branch
builds and all checks pass. Tasks 5 to 7 change no code unless they find a fault.

To apply a patch, run `git apply openspec/changes/pay-down-android-app-complexity/patches/<name>`. When one does not apply
because `master` moved, make the same change by hand by the task's Interfaces and `design.md`, and list that in the pull request.

**The task check** of Tasks 1 to 4 is these commands. Run the two lines at the same time:

1. from `android/`: `./gradlew :app:testDebugUnitTest :app:detekt spotlessCheck :app:compileDebugAndroidTestKotlin --parallel --continue`; expected BUILD SUCCESSFUL;
2. from the root: `python3 -I verify/complexity/cli.py update`, then `python3 -I verify/complexity/cli.py check --full`; expected `complexity: PASS`, and a diff of `baseline.tsv` that only removes the lines the task names.

---

### Task 1 (tasks.md 1.1): Screens

**Files:** in `android/app/src/`
- Modify: `main/java/me/nagaev/veles/permissions/ui/components/SensitiveNotificationsCard.kt`, `main/java/me/nagaev/veles/permissions/ui/VelesPermissionsApp.kt`, `main/java/me/nagaev/veles/connections/ConnectionsRoute.kt`, `debug/java/me/nagaev/veles/debugpairing/PairingDebugScreen.kt`
- Patch: `patches/1-screens.patch`

**Interfaces:** all private in their file; all composable except `connectionsActions` and the three state checks.

| File | Functions |
|---|---|
| Card | `ProgressRow(state)`, `GrantSections(offerForceStop: Boolean, offerCompanion: Boolean, onOpenAppInfo, onEnableViaCompanion)`, `ForceStopHelp(onOpenAppInfo)`, `CompanionOffer(onOpenPairingGuide, onEnableViaCompanion)`; on `SensitiveNotificationsUiState`: `needsNoCard()`, `isInProgress()`, `canEnableViaCompanion()` |
| App | `TestDestination()`, `BankConfigsDestination(navController)`, `BankConfigEditDestination(navController, configId: Long)`, `OpenConnectionsEffect(navController, openConnections)` |
| Connections | `connectionsActions(viewModel, context, permissions: ActivityResultLauncher<Array<String>>): ConnectionsActions` |
| Debug screen | `PairingWindow(state: PairingDebugState)`, `PeerList(peers: List<PeerSummary>?, onRevoke: (String) -> Unit, onMutualRemove: (String) -> Unit)`, `ResetDialog(onDismiss, onConfirm)` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Layout", "State", "Connections actions" and "Navigation".
- [ ] **Step 2: Run the task check.** Removed: `SensitiveNotificationsCard`, `VelesNavHost`, `ConnectionsRoute`, `PairingDebugContent`.
- [ ] **Step 3: Commit** with the baseline: `refactor(android): split the permission, navigation and pairing screens`.

### Task 2 (tasks.md 1.2): Services and session engine

**Files:** in `android/app/src/main/java/me/nagaev/veles/`
- Modify: `otp/handlers/HandlerChainReloader.kt`, `permissions/services/CompanionAssociationService.kt`, `session/PhoneSessionEngine.kt`
- Patch: `patches/2-services-and-engine.patch`

**Interfaces:** private members of the class of the file.

- `HandlerChainReloader.handlerFor(config: BankHandlerConfig): MessageHandler?`; null means that the config is skipped.
- `CompanionAssociationService.associationCallback(cont: CancellableContinuation<AssociationOutcome>)`, a `CompanionDeviceManager.Callback`.
- `PhoneSessionEngine.classAllows(type: Int, direction: Direction): Boolean`, used by `deliver` and `sealApplication`.

- [ ] **Step 1: Apply the patch** and compare it with the rules "Handler chain", "Companion callback", "Inbound records" and "Outbound records".
- [ ] **Step 2: Run the task check.** Removed: `HandlerChainReloader.start`, `CompanionAssociationService.associate`, `PhoneSessionEngine.deliver`, `PhoneSessionEngine.sealApplication`.
- [ ] **Step 3: Commit** with the baseline: `refactor(android): split the handler reload, association and session checks`.

### Task 3 (tasks.md 1.3): Conformance runner

**Files:**
- Modify: `android/app/src/test/java/me/nagaev/veles/session/ScenarioConformanceTest.kt`
- Patch: `patches/3-conformance-runner.patch`

**Interfaces:**
- Private in `Effects`: the list `OBSERVATIONS`, and `sessionObservation`, `rejectionObservation`, `transferObservation`, `activationObservation`, each `(name: String, run: ScenarioRun): Boolean?`, where null means that another table owns the name.
- Private in `PhoneScenario`: `noteStore`, `noteSends`, `advanceExpectedRx`, `authorizedFromClient(type: Int, sessionClass: SessionClass?): Boolean`, and the constant `OPEN_FAILURES`.

- [ ] **Step 1: Apply the patch** and compare it with the rule "Conformance runner". No `assert` line and no text of an effect entry changes.
- [ ] **Step 2: Run the task check.** Removed: `Effects.observe`, `PhoneScenario.record`.
- [ ] **Step 3: Commit** with the baseline: `test(android): split the conformance runner's observations`.

### Task 4 (tasks.md 1.4): Device tests

**Files:** in `android/app/src/androidTest/java/me/nagaev/veles/`
- Modify: `crypto/PairingInstrumentedTest.kt`, `sharing/SharingFeasibilityTest.kt`, `sharing/SharingInteropPhysicalTest.kt`
- Patch: `patches/4-device-tests.patch`

**Interfaces:** private in the test class of the file.

- `PairingInstrumentedTest.exchangeFrozenVector(i: JSONObject, o: JSONObject)`
- `SharingFeasibilityTest.publishEvidenceUntil(stop: File, evidence: File, transport: File, context: Context, startedAt: Long)`, suspending
- `SharingInteropPhysicalTest.ObservedPeripheral(id: String) : ConnectionListener`, an inner class with `start(onAdvertising: () -> Unit)`, `close()`, `handleCommand(command: File, ack: File)`, `sample(): String` and the arrays `states`, `records`, `injections`

- [ ] **Step 1: Apply the patch** and compare it with the rule "Device tests".
- [ ] **Step 2: Run the task check.** Removed: the three `androidTest` lines. No line of `android/` is left in `baseline.tsv`.
- [ ] **Step 3: Commit** with the baseline: `test(android): split the pairing and radio device tests`.

### Task 5 (tasks.md 2.1): Checks

- [ ] **Step 1: Run**, the first two at the same time and the third after the second, because both use the build folder of `android/`:
  1. from the root `python3 -I verify/complexity/cli.py check --full`; expected `complexity: PASS`;
  2. from `android/` `./gradlew testDebugUnitTest detekt spotlessCheck lintDebug --parallel --continue`; expected BUILD SUCCESSFUL;
  3. from `android/` `./gradlew :app:assembleRelease :app:releaseHookGuard`; expected BUILD SUCCESSFUL.
- [ ] **Step 2: Check the scores.** `grep android/ verify/complexity/baseline.tsv` prints nothing.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.

### Task 6 (tasks.md 2.2): Emulator

Load the `homepc` skill, run `homepc ensure` and `homepc emulator start Pixel_10_Pro`. Never use `connectedDebugAndroidTest`: it uninstalls the app after the run.

- [ ] **Step 1: Pairing vectors.** `VELES_RUN_EXPIRY=false bash rust/scripts/test-jni-conformance.sh <emulator serial>`. Expected: `OK (`, with `separateConformanceLibraryMatchesEveryFrozenPairingVector` passed, not skipped. The script installs the debug app and its test package. When an install fails because of another signer, change nothing on the emulator and ask.
- [ ] **Step 2: Screen tests**, with `adb -s <serial> shell am instrument -w -e class <classes> me.nagaev.veles.debug.test/androidx.test.runner.AndroidJUnitRunner` and these classes, joined by commas: `me.nagaev.permissions.ui.VelesPermissionsAppTests`, `me.nagaev.veles.permissions.ui.SensitiveNotificationsCardComposeTest`, `me.nagaev.veles.connections.ConnectionsRouteTest`, `me.nagaev.veles.connections.ConnectionsScreenTest`, `me.nagaev.veles.connections.ConnectionsPairingRemovalTest`. Expected: `OK (`. For a failure, run the same class on a build of the merge base before you call it a fault of the split.
- [ ] **Step 3: Stop the emulator** with `homepc emulator stop`.

### Task 7 (tasks.md 2.3): Phones and Chrome on Windows

Use the NE2215 (`864a3db0`) for Steps 1 to 3, because it has a lock screen. When a phone or the computer cannot be reached, ask the owner as `task-run`'s Park says; never report a run as done.

- [ ] **Step 1: Prepare** the phone and Chrome as Task 12, Steps 1 and 2, of `openspec/changes/archive/2026-12-24-otp-14-protected-pull/plan.md` says, with the fixture package `me.nagaev.veles.otp23` of this commit and the certificate comparison. The key files are in this worktree already. Note the settings that you change. Raise the screen timeout for the run.
  - Build, from `android/`: `./gradlew --init-script config/android_keys/fixture-signing.gradle assembleDebug assembleDebugAndroidTest`. Install the app on the NE2215, and both packages on the OnePlus 6T, which already has an older `me.nagaev.veles.otp23.test`. Compare the certificates of both packages first. Afterwards check on the 6T that `lastUpdateTime` of both packages is the time of this install: otherwise Step 4 would run the old test code.
  - Before the install on the NE2215, build the same app from a scratch clone of the merge base with the key folder copied in, install it, open the debug pairing screen and save its element list (`uiautomator dump`) in the three states: closed, window open and reset dialog open. Redact the code, ids and fingerprints. Then install this commit's app and check `lastUpdateTime`. Delete the clone with its key copy after Step 5.
- [ ] **Step 2: Screens**, in the fixture app:

| Scenario | Expected | Split code it runs |
|---|---|---|
| With the app-op `RECEIVE_SENSITIVE_NOTIFICATIONS` not allowed, open the home screen, open the other options, press the check | the card shows the progress row, then the same options, still open | card sections, `fallbacksExpanded` |
| Press the button that enables access, dismiss the system dialog; press it again and accept | after the first the card stays without a crash; after the second the grant is tried | companion callback |
| Open every tab; the test tab sends a sample message | each opens; the sample gives a notification | navigation, handler chain |
| Bank configs: add one for a test text, edit it, export, import the file, then post a notification with that text and a new code | the editor is empty for a new one and filled for an edit; the file round trip works; the code is found without an app restart | destinations, handler chain |
| With the Bluetooth permission not granted, switch sharing on | Android asks; after the grant sharing starts | connections actions |
| Open the debug pairing screen, start and cancel a window, open the reset dialog and cancel it | texts, order and element bounds equal the lists saved from the merge base in Step 1; the secure flag blocks screenshots | debug screen |

- [ ] **Step 3: Sharing** with Chrome, posting a new six-digit code each time: pair from the Connections screen; one code while connected; `Refresh codes`; close the connector tab, open it and connect, then one code; five idle minutes, then one code; remove the computer in the debug screen's list, then one code. Expected: each code shows once, the idle session stays usable, and after the removal nothing arrives. This runs `classAllows` in both directions, the heartbeat gate and `PeerList`.
- [ ] **Step 4: Radio tests**, the OnePlus 6T (`2be02e41`) as server and the NE2215 as central. The central needs a scan permission that no build of this repository has, and must stay connected for 15 seconds. So build the central's two packages from a scratch clone of this commit outside the repository, with the key folder copied in:
  - in `cccdBeforeMtuIsRejectedOnRealRadio`, add `Thread.sleep(15_000)` after `positive_phase_complete`;
  - build with two init scripts, the fixture signing script and a second one that adds a manifest with only the scan permission, flagged `neverForLocation`, through `addStaticManifestFile`, as Task 7, Step 3, of `openspec/changes/archive/2026-12-23-harden-ble-transport/plan.md` does. Do not use the script of the OTP-23 evidence: its paths are gone, it does not sign, and it replaces the debug manifest;
  - install both packages on the NE2215 after the certificate comparison, keep the phone unlocked, and grant the scan permission in the dialog.

  Never commit that copy. Then, each time starting the server first and the central after the server's ready file exists:
  1. `SharingInteropPhysicalTest#holdObservedPeripheral` with `otp23_a01=true` and a run id. While the central is connected, put `files/otp23-a01-command.json` in place, written under another name and then moved, because the server parses the file as soon as it exists, with that `run_id`, a new `nonce` and `cmd` `inject_duplicate_connected`; then create `files/otp23-a01-stop`. Expected: `OK (1 test)` on both phones, an ack with the nonce, and `otp23-a01-server.json` with status `CAPTURED`, at least one record and one injection.
  2. `SharingFeasibilityTest` with `otp23=true`, `otp23_transport_evidence=true`, `otp23_run_id=<id>` and `otp23_unsolicited_after_s=2`, the central again; then create `files/otp23-stop`. Expected: `OK (1 test)` on the server, one push in `otp23-unsolicited.json` and `final: true` in `otp23-transport-evidence.json`.
- [ ] **Step 5: Read the log** of the app's processes for the whole run. Expected: no crash, and no exception from `me.nagaev.veles` except one that a test provokes. For any other, find out from the code whether the split can cause it.
- [ ] **Step 6: Restore.** Install the normal fixture build on the NE2215 again, restore the noted settings, the app-op, the permission and the listener access, remove the test pairing and the test bank config, stop sharing, delete the files of Step 4 and run `homepc session end`. Write the commit, devices, versions and each result to `device-run.md` of this change, and commit it: `docs(openspec): record the device run`.

## Pull request

The title is `refactor(android): pay down the app's cognitive complexity`. The body holds `Closes raidenyn/veles-android#221`, the scores before and after, the device run with anything NOT RUN, and the entries under "Decided without you" in `brainstorm.md`.
