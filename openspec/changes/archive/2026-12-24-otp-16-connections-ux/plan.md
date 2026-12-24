Planning: detailed

# Desktop Sharing and Connections UX Implementation Plan

> **For agentic workers:** the executor is chosen by the schema's apply step (`Execution: direct`). Steps use checkbox (`- [ ]`) syntax for tracking; tick the matching task in `tasks.md` as well.

**Goal:** Android users can turn on, pair, watch, configure and revoke desktop sharing from a Connections screen, in release builds too.

**Architecture:** `sharing.DesktopSharing` is the one facade into the transport; it joins the running service (`SharingRuntime`) with an offline coordinator. `connections/` holds the view model and Compose UI. `SharingService` gets small wiring additions; `SessionHost`, `PhonePairingMachine` and the coordinator's logic do not change.

**Tech Stack:** Kotlin, Compose Material 3, Hilt, coroutines, JUnit 4, MockK, Robolectric (unit), Compose UI test (instrumented). No new dependency.

**Spec:** `openspec/changes/otp-16-connections-ux/design.md` (D1 to D8) and `specs/` beside it.

## Global Constraints

- All paths below are relative to `android/app/src/`; `main/` means `main/java/me/nagaev/veles/`, `test/` means `test/java/me/nagaev/veles/`, `androidTest/` means `androidTest/java/me/nagaev/veles/`. Run Gradle from `android/`.
- No new dependency, permission or stored field. minSdk 33.
- Unit tests: injected clock or virtual time, never sleep.
- The pairing code never enters a state class, saved state, log, notification or broadcast.
- No OTP code or data crosses into the transport packages (`sharing`, `session`, `pairing`, `trust`, `crypto`); these may import only `R`, `BuildConfig`, `common.ui.TestTags` and `permissions.PermissionsActivity` from the app.
- No string of `releaseHookForbidden` (`app/build.gradle.kts`) may appear in main sources or resources. Case matters; for example avoid "Pairing code", "Pairing fingerprint", "Revoke peer", "Reset identity", "Reset failed".
- `BuildSessionExtensions.detach()` stays the first statement of `shutdownSessions()`.
- Never regenerate keys, uninstall or clear app data on the phones. `connectedDebugAndroidTest` uninstalls the app, so run it only on an emulator.
- Conventional Commits; end each message with the session's attribution line.

## Review Focus

- The service starts or stops while an offline removal or reset runs: the change must reach the new owner, and no deleted identity stays cached (Tasks 3, 4).
- The code is accepted in the last second of the window: the result must be finishing or paired, never expired (Task 1).
- A hostile or odd device name (blank, line breaks, bidirectional characters, long): one clean line, the fingerprint still visible (Tasks 5, 6).
- One transient storage failure: no destructive reset is offered once trust can be read again (Tasks 2, 3, 5).
- Rotation or a relaunch from recent apps after a notification tap: Connections must not open again (Task 7).

## File Structure

| File | Responsibility |
|---|---|
| `main/pairing/PairingWindow.kt` (modify) | snapshot with generation, remaining time and end reason |
| `main/sharing/PairingControl.kt` (create) | `PairingPhase` and its derivation |
| `main/sharing/SharingState.kt`, `SharingCardText.kt`, `SharingCard.kt` (modify) | recheck; copy mapping; status-only card |
| `main/trust/PeerOperations.kt` (create) | interface of the coordinator's four operations |
| `main/sharing/SharingRuntime.kt` (create) | handle on the running service and the change counter |
| `main/sharing/DesktopSharing.kt` (create) | facade, `RemoveOutcome`, `AndroidDesktopSharing`, `NoPeerSessions` |
| `main/sharing/SharingService.kt` (modify) | attach, detach, change signals, notification |
| `main/connections/ConnectionsState.kt`, `ConnectionsViewModel.kt` (create) | UI logic |
| `main/connections/ConnectionsScreen.kt`, `ConnectionsDialogs.kt`, `ConnectionsRoute.kt` (create) | UI, dialogs, Android launchers |
| `main/sharing/RecheckEffect.kt` (create) | recheck on resume and on adapter changes, for the card and the screen |
| `main/connections/di/ConnectionsModule.kt` (create) | provides `DesktopSharing` |
| `main/permissions/PermissionsActivity.kt`, `permissions/ui/VelesPermissionsApp.kt`, `permissions/ui/PermissionsScreen.kt`, `common/ui/VelesBottomBar.kt`, `common/ui/TestTags.kt` (modify) | entry, route, tags |
| `main/res/values/sharing.xml` (modify, under `main/res`) | all new copy |

Order: Tasks 1 to 3 build and test without touching behaviour of the running app, except the card copy in Task 2. After Task 2 the old card still has its buttons, with their labels changed; Task 7 removes them. After Task 4 the notification opens the activity, and the route it asks for arrives in Task 7; until then it lands on Home. Every task leaves the app building and its tests green.

---

### Task 1: Pairing phases (tasks.md 1.1)

**Files:**
- Modify: `main/pairing/PairingWindow.kt`
- Create: `main/sharing/PairingControl.kt`
- Test: `test/pairing/PairingWindowTest.kt`, `test/sharing/PairingControlTest.kt`

**Interfaces:**
- Produces, in `me.nagaev.veles.pairing`:

```kotlin
data class WindowEnd(val expired: Boolean, val atMillis: Long)
data class WindowSnapshot(val generation: Int, val remainingMillis: Long?, val end: WindowEnd?)
fun PairingWindow.snapshot(): WindowSnapshot   // a member; purges an expired window first
```

- Produces, in `me.nagaev.veles.sharing`: `PairingPhase` exactly as in design D4, and

```kotlin
internal class PairingControl(private val window: PairingWindow, private val clock: () -> Long) {
    fun start(): Boolean          // false when a window is already open
    fun cancel()                  // closes the window and dismisses this generation
    fun dismiss()                 // dismisses a final phase; no effect while Open or Finishing
    fun onFingerprint(display: String)
    fun phase(): PairingPhase
    fun code(): String?           // null when closed; the byte copy is zeroed
}
```

- [ ] **Step 1: Write failing window tests** in `PairingWindowTest` (class has `now`, `ScriptedRandom`, `PAIRING_ID`, `draw`):

```kotlin
@Test fun snapshot_before_the_first_window() =
    assertEquals(WindowSnapshot(0, null, null), PairingWindow({ now }).snapshot())

@Test fun snapshot_counts_down_and_reports_the_deadline() {
    now = 1_000L
    val window = PairingWindow({ now }); window.open()
    assertEquals(WindowSnapshot(1, 300_000L, null), window.snapshot())
    now += 299_999L
    assertEquals(1L, window.snapshot().remainingMillis)
    now += 50_000L
    assertEquals(WindowSnapshot(1, null, WindowEnd(expired = true, atMillis = 301_000L)), window.snapshot())
}

@Test fun snapshot_after_cancel_and_reopen() {
    val window = PairingWindow({ now }); window.open()
    now = 5_000L
    window.cancel(); window.cancel()
    assertEquals(WindowSnapshot(1, null, WindowEnd(expired = false, atMillis = 5_000L)), window.snapshot())
    now = 6_000L
    window.cancel()
    assertEquals(5_000L, window.snapshot().end?.atMillis)
    window.open()
    assertEquals(WindowSnapshot(2, 300_000L, null), window.snapshot())
}
```

- [ ] **Step 2: Write failing control tests** in `PairingControlTest`, a plain JUnit class with `private var now = 0L`, a real `PairingWindow({ now })` and the control. `consume()` below is `window.cancel()`, which is what the machine calls at a verified `cB`:
  - `idleBeforeStart`: `phase() == Idle`, `code() == null`.
  - `openShowsRemainingAndCode`: `start()` is true; `Open(1, 300_000)`; `code()` equals `String(window.codeBytes(), US_ASCII)`.
  - `secondStartIsRefused`: the second `start()` is false; generation stays 1; the code is unchanged.
  - `expires`: at 299 999 `Open(1, 1)`; at 300 000 `Expired` and `code() == null`; `dismiss()` gives `Idle`.
  - `cancelReturnsToIdle`: `cancel()` gives `Idle`, `window.isOpen()` false.
  - `acceptedCodeFinishesThenPairs`: `consume()` gives `Finishing`; `onFingerprint("3D9F 07B2 C41A")` gives `Paired("3D9F 07B2 C41A")`.
  - `acceptedInTheLastMillisecondIsNotExpired`: consume at 299 999, read at 300 500: `Finishing`.
  - `noResultFailsAfterThirtySeconds`: consume at 10 000; at 39 999 `Finishing`; at 40 000 `Failed`; a later fingerprint gives `Paired`.
  - `lateFirstReadUsesTheRealEnd`: consume at 10 000, first read at 100 000: `Failed`.
  - `dismissDoesNotHideFinishing`: consume, `dismiss()`, still `Finishing`.
  - `lateFingerprintDoesNotEndANewWindow`: consume at 0, `start()` at 30 000, `onFingerprint(...)`: still `Open(2, …)`; then expiry gives `Expired`, not `Paired`.
  - `earlierFingerprintIsNotReused`: pair once; `start()`; consume: `Finishing`, then `Failed` after 30 s.
  - `windowOpenedElsewhereIsShown`: `window.open()` directly: `Open`.
- [ ] **Step 3:** Run `./gradlew testDebugUnitTest --tests "*PairingWindowTest" --tests "*PairingControlTest"`. Expected: compilation fails, names not defined.
- [ ] **Step 4: Implement.** In `PairingWindow`: `open` increments the generation and clears the end; `expireIfNeeded` records `WindowEnd(true, openedAt + WINDOW_MILLIS)`; `cancel` records `WindowEnd(false, clock())` only when a window was open after the expiry check. `PairingControl` stores `dismissedGeneration` and `fingerprint: Pair<Int, String>?` under one lock, drops a fingerprint while a window is open and else tags it with `window.snapshot().generation`, and evaluates the rules in the order of design D4. The limit is `PairingLimits().requestInactivityTimeoutMillis`.
- [ ] **Step 5:** Run the same command. Expected: PASS. Then `--tests "me.nagaev.veles.pairing.*"`: PASS, so window behaviour is unchanged.
- [ ] **Step 6: Commit** `feat(android): derive pairing phases from the pairing window`.

### Task 2: Recheck and copy (tasks.md 1.2)

**Files:**
- Modify: `main/sharing/SharingState.kt`, `main/sharing/SharingCardText.kt`, `main/sharing/SharingCard.kt`, `main/res/values/sharing.xml`
- Test: `test/sharing/SharingStateTest.kt`, `test/sharing/SharingCardTextTest.kt`

**Interfaces:**
- Produces: `SharingState.recheck(context: Context)`; `SharingState.trustFailures: Long` (grows on each `updateTrustStatus(RE_PAIR_REQUIRED)`) and `SharingState.trustWasRead(failuresBefore: Long)` (publishes `OK` only when the count is unchanged; both and `updateTrustStatus` under one lock); `internal fun sharingCardLines(enabled: Boolean, availability: SharingAvailability, trust: TrustStatus = TrustStatus.OK): List<Int>`.

- [ ] **Step 1: Write failing recheck tests** in `SharingStateTest`, using its `ready()` helper, `SharingState.update(...)` and `setEnabled`:

| Test | Enabled | Published | Phone | Expected |
|---|---|---|---|---|
| `recheckClearsBluetoothOff` | false and true | `BluetoothOff` | ready | `Disabled` |
| `recheckClearsPermission` | false | `PermissionRequired` | ready | `Disabled` |
| `recheckReplacesTheProblem` | false | `PermissionRequired` | granted, adapter off | `BluetoothOff` |
| `recheckLeavesUnusedSharingAlone` | false | `Disabled` | adapter off | `Disabled` |
| `recheckPublishesWhenEnabled` | true | `Disabled` | adapter off | `BluetoothOff` |
| `recheckKeepsAttemptResults` | true | `Unsupported`, `Failed` | ready | unchanged |
| `recheckIgnoresRunning` | true | `Starting`, `Advertising` | adapter off | unchanged |

  Each also asserts that `SharingState.enabled` did not change. Extend the `@After` with `SharingState.update(SharingAvailability.Disabled)` and `updateTrustStatus(OK)`.
  Add `readClearsAnOlderFailure` (failure, take the count, `trustWasRead(count)`: `OK`) and `readKeepsANewerFailure` (take the count, failure, `trustWasRead(count)`: `RE_PAIR_REQUIRED`).
- [ ] **Step 2: Update `SharingCardTextTest`** to the exact copy below and add `trustLineFollowsTheStateLines` (`RE_PAIR_REQUIRED` appends `R.string.sharing_trust_unreadable` in all 14 combinations; `OK` never does).
- [ ] **Step 3:** Run `./gradlew testDebugUnitTest --tests "*SharingStateTest" --tests "*SharingCardTextTest"`. Expected: FAIL.
- [ ] **Step 4: Implement.** The mapping keeps its structure. Copy in `sharing.xml` (existing names keep their role):

| Name | Text |
|---|---|
| `sharing_title` | Desktop Sharing |
| `sharing_enabled_unavailable` | Turned on, but not running. |
| `sharing_stopped` | Turned on, but not running. This can happen after an app update, a restart or the system stopping the app. |
| `sharing_disabled` | Off |
| `sharing_starting` | Starting… |
| `sharing_advertising` | On. Paired devices nearby can connect. |
| `sharing_unsupported` | This phone can't share over Bluetooth. |
| `sharing_permission` | The Nearby devices permission is missing. |
| `sharing_bluetooth_off` | Bluetooth is off. |
| `sharing_failed` | The Bluetooth service stopped. |
| `sharing_trust_unreadable` | Paired devices can't be read. Open to fix this. |
| `sharing_start` | Turn on |
| `sharing_stop` | Stop sharing |

  `sharing_notification` changes in Task 4. `SharingCard` passes `SharingState.trustStatus` to the mapping; its buttons stay until Task 7.
- [ ] **Step 5:** Run the same command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(android): recheck blocked sharing states and reword the sharing card`.

### Task 3: Runtime handle and facade (tasks.md 1.3)

**Files:**
- Create: `main/trust/PeerOperations.kt`, `main/sharing/SharingRuntime.kt`, `main/sharing/DesktopSharing.kt`
- Modify: `main/trust/PeerRevocationCoordinator.kt` (implements the interface; `override` on four methods)
- Test: `test/sharing/DesktopSharingTest.kt`

**Interfaces:**
- Consumes: `PairingControl` (Task 1), `SharingState.recheck` (Task 2).
- Produces: `DesktopSharing` and `RemoveOutcome` exactly as in design D1, and

```kotlin
interface PeerOperations {                          // package trust
    suspend fun peers(): List<PeerSummary>
    suspend fun revoke(peerId: String)
    suspend fun removeMutually(peerId: String): RemovalResult
    suspend fun reset()
}

internal object SharingRuntime {                    // package sharing
    /** [cancelPairing] returns the running cancel; a new window is refused until it ends. */
    class Live(val peers: PeerOperations, val pairing: PairingControl, val cancelPairing: () -> Job)
    val live: StateFlow<Live?>
    val resets: Long                                // facade resets that ended, failed ones included
    fun resetEnded()
    val changes: StateFlow<Long>
    fun attach(value: Live)
    fun detach()
    fun changed()
}

internal object NoPeerSessions : PeerSessions       // no session; requestRemoval = KEPT_NOT_CONNECTED

internal class AndroidDesktopSharing(
    private val context: Context,
    private val scope: CoroutineScope,
    offline: () -> PeerOperations = { offlinePeers(context, scope) },
) : DesktopSharing

internal fun offlinePeers(context: Context, scope: CoroutineScope): PeerOperations
```

- [ ] **Step 1: Write failing tests** in `DesktopSharingTest` (Robolectric, sdk 33, `runTest`, `scope = backgroundScope`). `FakePeers : PeerOperations` records calls into a list, has settable `removal: RemovalResult`, `failure: TrustException?` and an optional `gate: CompletableDeferred<Unit>` awaited inside `revoke` and `reset`. `@After`: `SharingRuntime.detach()`, `SharingState` reset as in `SharingServiceTest`.
  - `offlineOwnerListsAndRemoves`: no live owner; `devices()` returns the fake's list; `remove("aa")` gives `REMOVED_HERE` with calls `removeMutually:aa, revoke:aa` on the offline fake.
  - `liveOwnerIsPreferred`: attached; the offline factory is never invoked.
  - `answeredRemovalAlsoRevokesLocally`: `removal = REMOVED` gives `REMOVED_BOTH` and still calls `revoke`.
  - `unansweredRemovalIsLocal`: `KEPT_NO_RESPONSE` gives `REMOVED_HERE` after `revoke`.
  - `failedRemovalIsReported`: `failure` set gives `FAILED`.
  - `ownerThatAppearsMeanwhileGetsTheChange`: start `remove` with the offline fake gated in `revoke`; attach a live fake; open the gate; the live fake recorded `revoke:aa`. The same for `reset`.
  - `resetIsCountedBeforeTheOwnerIsRead`: a `reset` on the offline or a live owner raises `SharingRuntime.resets` by one, also when it throws; a live fake attached inside the offline fake's `reset` body sees the raised count when its own `reset` runs.
  - `lastRunDecides`: the offline fake fails, the live fake that appeared succeeds: `reset()` true and a later read may clear the status; `remove` gives `REMOVED_HERE`. The other way round: false and `FAILED`. `REMOVED_BOTH` from the first run and success of the second gives `REMOVED_BOTH`.
  - `successfulReadClearsTheStatus`: status `RE_PAIR_REQUIRED`, `devices()` succeeds: `OK`. A throwing `devices()` leaves it, and from `OK` sets it to `RE_PAIR_REQUIRED`. A failure reported while the read is gated leaves it.
  - `failedResetKeepsTheStatus`: `reset()` fails, the fake publishes `RE_PAIR_REQUIRED` and, before it throws, a `devices()` call succeeds: still `RE_PAIR_REQUIRED`. A `devices()` that succeeds after the failure leaves it too; after a successful `reset()` that publishes `OK` it is `OK`, and stays so after a read.
  - `ownerThatLeavesMeanwhile`: gate the live fake, detach, open the gate: finishes, no call on the offline fake.
  - `cancelledCallerDoesNotStopTheRemoval`: cancel the caller while gated, open the gate: `revoke` completed.
  - `resetReportsFailure`: `reset()` is false when the fake throws, else true.
  - `pairingWithoutService`: `pairing() == Idle`, `pairingCode() == null`, `startPairing() == false`; cancel and dismiss do nothing.
  - `cancelPairingEndsWindowAndEnrollment`: attached with a real `PairingControl`; the phase is `Idle` and the `cancelPairing` lambda ran once.
  - `startIsRefusedWhileACancelRuns`: the lambda returns an open `Job`: `startPairing()` false and no window; after the job completes it is true.
  - `changesGrowOnAttachDetachAndStartPairing`.
  - `startWithoutPrerequisitePublishesIt`: adapter off: `BluetoothOff`, `enabled` false, `shadowOf(app).nextStartedService == null`.
  - `startAndStopReachTheService`: ready phone: the started intent is `SharingService`; after `update(Advertising)`, `stop()` starts it with action `SharingService.STOP`.
  - `stopWhileNotRunning`: enabled with `Failed`: `stop()` gives `enabled` false, `Disabled`, no service intent.
- [ ] **Step 2:** Run `./gradlew testDebugUnitTest --tests "*DesktopSharingTest"`. Expected: compilation fails.
- [ ] **Step 3: Implement.** `start()` moves the logic of `SharingCard`'s `start` lambda unchanged. `remove` and `reset` share one helper; this order is decided:

```kotlin
private suspend fun <T> onOwner(combine: (previous: T, last: T) -> T, block: suspend (PeerOperations) -> T): T = scope.async {
    var used = SharingRuntime.live.value
    var result = block(used?.peers ?: offlineOwner)     // each reset block calls resetEnded() in a finally
    while (true) {
        val now = SharingRuntime.live.value ?: break
        if (now === used) break
        used = now
        result = combine(result, block(now.peers))
    }
    result
}.await()
```

  Catch `TrustException` inside `block`, so a failure does not cancel `scope`. `combine` returns the last result, except that a removal stays `REMOVED_BOTH` when an earlier run returned it and the last run did not fail. `offlinePeers` builds the coordinator of design D3 with `createAndroidTrustRepository(context, { _, _, _ -> false }, onStoreFailure = { SharingState.updateTrustStatus(RE_PAIR_REQUIRED) })`. `devices()` takes `SharingState.trustFailures` first and calls `trustWasRead` after a success unless the private `resetFailed` flag is set; on a `TrustException` it publishes `RE_PAIR_REQUIRED` and rethrows; `reset` sets that flag before it calls the owner and clears it only on success. Correct the sentence in the KDoc of `PeerRevocationCoordinator.reset` that calls a completed reset "the one recovery" from the latched status. Call `SharingRuntime.changed()` after `remove`, `reset`, `startPairing`, `cancelPairing` and `dismissPairing`.
- [ ] **Step 4:** Run the same command, then `--tests "me.nagaev.veles.trust.*"`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): add the desktop sharing facade with offline device management`.

### Task 4: Service wiring and notification (tasks.md 1.4)

**Files:**
- Modify: `main/sharing/SharingService.kt`, `main/permissions/PermissionsActivity.kt` (constant only), `main/res/values/sharing.xml`, and the KDoc of `release/java/me/nagaev/veles/session/BuildSessionExtensions.kt` (it says that release builds can never open a pairing window and have no fingerprint surface; now only these debug hooks are absent there)
- Test: `test/sharing/SharingServiceTest.kt`

**Interfaces:**
- Consumes: `SharingRuntime`, `PairingControl`.
- Produces: `PermissionsActivity.ACTION_OPEN_CONNECTIONS = "me.nagaev.veles.action.OPEN_CONNECTIONS"`; `PairingEndpoint.control: PairingControl`; `ResettingTrust(delegate, identities, onChange: () -> Unit = {})`; `LocalIdentity.refreshAfterReset(resetsBefore: Long)`; `internal fun sharingNotification(context: Context, connected: Int): Notification`.

- [ ] **Step 1: Write failing tests** in `SharingServiceTest`:
  - `runningServiceIsAttachedAndDetached`: after `startedService()` `SharingRuntime.live.value` is not null; after `onGattState(Failed)` it is null.
  - `serviceStopEndsAnOpenWindow`: `live.pairing.start()`, then `STOP`: the kept control's `code()` is null.
  - `resetDuringStartRefreshesTheIdentity`: a repository fake whose `identity()` returns id A, then id B; take `SharingRuntime.resets`, `warm()`, `resetEnded()`, `refreshAfterReset(before)`: `current()` is B. Without the reset it stays A and `identity()` was read once. When the refresh read throws, no exception leaves the method and `currentOrEmpty()` is not A.
  - `repeatedStartKeepsTheCount`: with the last count at 1, a second start command posts "1 device connected".
  - `everyTrustWriteSignalsAChange`: a `ResettingTrust` over the file's existing repository fake (made to accept the calls) with a counter: `addPending`, `confirm`, `revoke`, `markAuthenticated` and `resetIdentity` add one each; `peers()` and `identity()` add none; a throwing delegate adds none.
  - `notificationOpensConnections`: `shadowOf(notification.contentIntent).savedIntent` has the action, the class `PermissionsActivity`, and the flags `FLAG_ACTIVITY_SINGLE_TOP or FLAG_ACTIVITY_CLEAR_TOP`.
  - `notificationTextHasOnlyTheCount`: for 0, 1 and 3: "No devices connected", "1 device connected", "3 devices connected"; title "Desktop Sharing is on".
  - `noNotificationAfterStop`: start, `STOP`, `SharingRuntime.changed()`, `shadowOf(Looper.getMainLooper()).idle()`: the notification manager's shadow has no notification 204.
- [ ] **Step 2:** Run `./gradlew testDebugUnitTest --tests "*SharingServiceTest"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `PairingEndpoint` creates `control = PairingControl(window, clock)` and passes the machine a fingerprint callback that calls `control.onFingerprint`, then the existing callback, then `SharingRuntime.changed()`.
  - `sessionHost()`: `ResettingTrust(..., SharingRuntime::changed)`; `onSessionClosed = { proofs.revoke(it); SharingRuntime.changed() }`; read `SharingRuntime.resets` before `LocalIdentity.warm()`; attach near the end, with `cancelPairing = { scope.launch { host.cancelPairings() } }`; then, as the last statement before `return host`, `identities.refreshAfterReset(before)`, which runs `refresh()` as `warm()` runs its load (`runBlocking`, `TrustException` leaves the cache cold) when the count changed.
  - `shutdownSessions()`: `SharingRuntime.detach()` directly after `BuildSessionExtensions.detach()`; cancel the notification job there too.
  - A `MainScope`-dispatched job collects `SharingRuntime.changes`, computes `host.authenticatedSessions().map { it.peerId }.distinct().size`, and calls `NotificationManager.notify(204, …)` only when the number changed. The service keeps the last number, sets it to 0 in `shutdownSessions()`, and `onStartCommand` builds its notification from it.
  - Strings: `sharing_notification_title` "Desktop Sharing is on"; plurals `sharing_notification_connected` (one "%1$d device connected", other "%1$d devices connected"); `sharing_notification_none` "No devices connected". Remove `sharing_notification`.
- [ ] **Step 4:** Run `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.*" --tests "me.nagaev.veles.pairing.*" --tests "me.nagaev.veles.debugpairing.*"`. Expected: PASS, `ShutdownOrderTest` included.
- [ ] **Step 5: Commit** `feat(android): show connected devices in the sharing notification`.

### Task 5: View model (tasks.md 2.1)

**Files:**
- Create: `main/connections/ConnectionsState.kt`, `main/connections/ConnectionsViewModel.kt`, `main/connections/di/ConnectionsModule.kt`
- Modify: `test/sharing/TransportBoundaryTest.kt`
- Test: `test/connections/ConnectionsViewModelTest.kt`, `test/connections/DeviceNameTest.kt`

**Interfaces:**
- Consumes: `DesktopSharing`; `SettingsRepository.deliveryPolicy`, `setDeliveryPolicy`.
- Produces:

```kotlin
internal data class ConnectionsState(
    val enabled: Boolean = false,
    val availability: SharingAvailability = SharingAvailability.Disabled,
    val trust: TrustStatus = TrustStatus.OK,
    val pairing: PairingPhase = PairingPhase.Idle,
    val devices: Devices = Devices.Loading,
    val policy: DeliveryPolicy = DeliveryPolicy.UNLOCKED_ONLY,
    val detailsOf: String? = null,       // installation id
    val confirm: Confirm? = null,
    val busy: Boolean = false,
    val notice: UiText? = null,
)
internal sealed interface Devices {
    data object Loading : Devices
    data object Unavailable : Devices
    data class Loaded(val all: List<PeerSummary>) : Devices   // connected = all.filter { it.connected }
}
internal sealed interface Confirm {
    data class Remove(val peer: PeerSummary) : Confirm
    data object Reset : Confirm
    data object AlwaysPolicy : Confirm
}
internal val ConnectionsState.canPair: Boolean            // availability == Advertising && !trustError
internal val ConnectionsState.trustError: Boolean         // trust != OK || devices is Unavailable
internal enum class Fix { REQUEST_PERMISSION, ENABLE_BLUETOOTH, START }
internal val ConnectionsState.fix: Fix?
internal fun cleanDeviceName(label: String): String?      // null when nothing printable is left
internal fun shortFingerprint(hex: String): String        // "3d9f07b2c41a…" -> "3D9F 07B2 C41A"

@HiltViewModel
internal class ConnectionsViewModel @Inject constructor(sharing: DesktopSharing, settings: SettingsRepository) : ViewModel() {
    val state: StateFlow<ConnectionsState>
    fun setEnabled(value: Boolean); fun start(); fun recheck()
    fun pair(); fun cancelPairing(); fun dismissPairing(); fun code(): String?
    fun showDetails(id: String?); fun askRemove(peer: PeerSummary)
    fun askReset(); fun selectPolicy(policy: DeliveryPolicy)
    fun confirm(); fun cancelConfirm(); fun dismissNotice()
}
```

- [ ] **Step 1: Write failing name tests**: `cleanDeviceName("  Chrome on\nPC ")` is `"Chrome on PC"`; `"\u202Eevil\u2066x"` is `"evilx"`; `""`, `"   "` and `"\u200B\u202E"` are null. `shortFingerprint` of 64 hex digits that start with `3d9f07b2c41a` is `"3D9F 07B2 C41A"`.
- [ ] **Step 2: Write failing view-model tests** with `StandardTestDispatcher` as Main, a `FakeDesktopSharing` (settable flows, `phase`, `peers`, `failure`, `calls` list, optional gate) and a mocked `SettingsRepository`:
  - `switchFollowsThePreferenceOnly`: enabled true with `BluetoothOff`: `state.enabled` true, `fix == ENABLE_BLUETOOTH`.
  - `fixForEachState`: `PermissionRequired` → `REQUEST_PERMISSION`; `BluetoothOff` → `ENABLE_BLUETOOTH`; `Failed` → `START`; `Disabled` with enabled → `START`; `Disabled` without → null; `Unsupported`, `Starting`, `Advertising` → null.
  - `pairNeedsRunningSharing`: with `Disabled`, `pair()` makes no call.
  - `countdownTicksEachSecond`: phase `Open(1, 300_000)`; the fake lowers it with virtual time; after `advanceTimeBy(2_000)` and `runCurrent()` the state shows the lower value; after `Expired` no further `pairing` read happens in 10 s.
  - `returningToAnOpenWindowTicks`: the phase is `Open` before the view model is created: it ticks without `pair()`.
  - `codeIsNotInTheState`: the fake's code is `042917`; `state.value.toString()` does not contain it, `code()` returns it.
  - `devicesReloadOnChange` and `idleScreenReadsOnce`: one read at start, one per `changes` step, none in 60 s of virtual time without a change.
  - `unreadableTrustIsNotAnEmptyList`: `failure` set gives `Devices.Unavailable`, `trustError` true, `canPair` false.
  - `readableAgainClearsTheError`: `failure` set and status `RE_PAIR_REQUIRED`; clear the failure, let the fake publish `OK` on the read, bump `changes`: `Loaded`, `trustError` false, `canPair` true with `Advertising`.
  - `returnReadsTrustAgain`: `failure` set, two reads failed; clear the failure without bumping `changes`, call `recheck()`: `Loaded`, `trustError` false. Without an error `recheck()` reads nothing.
  - `resetIsNotOfferedForReadableTrust`: the same, with `askReset()` in place of `recheck()`: `confirm` stays null and the error is gone. While the read still fails, or the status stays `RE_PAIR_REQUIRED` after a failed reset, `confirm == Reset`.
  - `openResetDialogClosesWhenTrustIsReadable`: dialog open, clear the failure, `recheck()`: `confirm` is null, no `reset` call.
  - `failedResetKeepsTheError`: `Loaded` with status `RE_PAIR_REQUIRED`: `trustError` true, `canPair` false.
  - `removalNeedsConfirmation`: `askRemove` then `cancelConfirm`: no `remove` call. `askRemove` then `confirm`: one call with that id, `busy` until it returns, then the notice per outcome.
  - `doubleConfirmRemovesOnce`.
  - `resetNeedsConfirmation`, with success and failure notices.
  - `alwaysNeedsConfirmation`: `selectPolicy(ALWAYS)` then `cancelConfirm` stores nothing; confirmed stores `ALWAYS`; `DISPLAY_ON` stores at once.
  - `detailsCloseWhenTheDeviceIsGone`: `detailsOf` becomes null when a reload no longer lists it.
  - `leavingDismissesAFinalPhaseOnly`: clearing the view model with `Expired` calls `dismissPairing`; with `Open` it calls neither cancel nor dismiss.
- [ ] **Step 3:** Run `./gradlew testDebugUnitTest --tests "me.nagaev.veles.connections.*"`. Expected: compilation fails.
- [ ] **Step 4: Implement.** `recheck()` calls `sharing.recheck()` and, when `trustError`, reloads the devices; `askReset()` reloads first and sets `confirm` only when `trustError` is still true, reading `sharing.trustStatus.value` directly. A reload that leaves `trustError` false clears `Confirm.Reset`. `cleanDeviceName` turns each whitespace run into one space, drops the general categories Cc, Cf, Co, Cn, Cs and trims. `ConnectionsModule` provides a singleton `AndroidDesktopSharing(context, scope)` with `@ApplicationScope`. Extend `allowedIntoTransport` with one pair per name actually imported, each file by path, under the comment `// OTP-16: the Connections UI sees device summaries and states, never an OTP.` Copy for notices, in `sharing.xml`: `connections_removed_both` "Pairing removed on both devices."; `connections_removed_here` "Removed from this phone. The other device may still list this phone until you remove it there."; `connections_remove_failed` "The device couldn't be removed. Try again."; `connections_reset_done` "All pairings were removed. Pair your devices again."; `connections_reset_error` "The reset didn't finish. Try again."
- [ ] **Step 5:** Run the same command and `--tests "*TransportBoundaryTest"`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(android): add the connections view model`.

### Task 6: Connections screen (tasks.md 2.2)

**Files:**
- Create: `main/connections/ConnectionsScreen.kt`, `ConnectionsDialogs.kt`, `ConnectionsRoute.kt`, `main/sharing/RecheckEffect.kt`
- Modify: `main/common/ui/TestTags.kt`, `main/res/values/sharing.xml`, `test/sharing/TransportBoundaryTest.kt`
- Test: `androidTest/connections/ConnectionsScreenTest.kt`, `androidTest/connections/ConnectionsRouteTest.kt`

**Interfaces:**
- Consumes: everything Task 5 produces; `sharingCardLines`.
- Produces: `@Composable internal fun ConnectionsScreen(state: ConnectionsState, code: String?, permissionBlocked: Boolean, actions: ConnectionsActions, onFix: (Fix) -> Unit, onBack: () -> Unit)`, where `ConnectionsActions` is an interface with the view model's user functions that the view model implements; `@Composable internal fun ConnectionsRoute(onBack: () -> Unit, viewModel: ConnectionsViewModel = hiltViewModel())`; `@Composable internal fun RecheckEffect(onRecheck: () -> Unit)` in `main/sharing/RecheckEffect.kt`, because the card in the transport package uses it too and may not import `connections` (add its pair to `allowedIntoTransport`); test tags `CONNECTIONS_SCREEN`, `CONNECTIONS_BACK`, `CONNECTIONS_SWITCH`, `CONNECTIONS_STATUS`, `CONNECTIONS_FIX`, `CONNECTIONS_PAIR`, `CONNECTIONS_CODE`, `CONNECTIONS_COUNTDOWN`, `CONNECTIONS_PAIR_CANCEL`, `CONNECTIONS_PAIR_RESULT`, `CONNECTIONS_DEVICE(id)`, `CONNECTIONS_DETAILS`, `CONNECTIONS_REMOVE`, `CONNECTIONS_CONFIRM`, `CONNECTIONS_CONFIRM_CANCEL`, `CONNECTIONS_POLICY(policy)`, `CONNECTIONS_RESET`, `CONNECTIONS_NOTICE`.

- [ ] **Step 1: Write failing screen tests** with `createComposeRule()` and `ConnectionsScreen` with fixed states:
  - `statusAndSwitchAreIndependent`: enabled with `BluetoothOff`: switch on, status "Turned on, but not running." and "Bluetooth is off.", fix button "Turn on Bluetooth".
  - `fixLabels`: "Allow nearby devices"; with `permissionBlocked` "Open app settings"; "Start again"; no fix node for `Unsupported`.
  - `pairDisabledUntilRunning`: button not enabled and "Turn on sharing first." shown for `Disabled`; enabled for `Advertising`; for `Advertising` with a trust error the button is not enabled and that hint is absent.
  - `codeAndCountdown`: `Open(1, 272_000)` with code `042917`: text "042 917", content description "0 4 2 9 1 7", countdown "Expires in 4:32"; `Open(1, 1)` shows "0:01".
  - `resultTexts`: `Finishing`, `Expired`, `Failed` and `Paired("3D9F 07B2 C41A")` show the copy below, no code node, and a new start only for the last three.
  - `deviceGroups`: one connected and one not appear under "Connected" and "Not connected"; `Loaded(empty)` shows "No paired devices yet."; a `PENDING` record shows "Setup not finished"; a blank label shows "Computer" for type 1 and "Watch" for type 2.
  - `detailsShowEveryField` and `removalDialogNamesTheDevice`: name and short fingerprint in both dialogs; the connected text mentions 10 seconds, the other does not.
  - `unreadableTrust`: `Unavailable`: error and reset shown, no device nodes, not "No paired devices yet."; `Loaded` with status `RE_PAIR_REQUIRED`: error, reset and the devices; healthy state has no reset node.
  - `policies`: three radio buttons, the current one selected.
  - `smallScreenLargeFont`: content in a 320 dp wide, 480 dp high box with `LocalDensity` font scale 2.0: each control tag can be reached with `performScrollToNode`, is displayed, and is at least 48 dp high; countdown and fix labels report no visual overflow through `GetTextLayoutResult`.
  - `semantics`: section titles have `Heading`; the status and the pairing result have a polite `LiveRegion`, the countdown has none.
- [ ] **Step 2: Write failing route tests** with `createAndroidComposeRule<ComponentActivity>()` and a view model over a fake `DesktopSharing` in this source set: `secureOnlyWhileCodeIsShown` (flag absent; phase `Open`: `FLAG_SECURE` set; phase `Expired`: cleared; leaving the composition while `Open`: cleared) and `recheckRunsOnResume` (move the activity to `STARTED` and back: one more `recheck` call).
- [ ] **Step 3: Implement** as in design D8. The screen calls `sharingCardLines(enabled, availability)` without the trust argument, as it has its own trust section. `ConnectionsRoute`: `RequestMultiplePermissions` for `BLUETOOTH_CONNECT` and `BLUETOOTH_ADVERTISE`, then `start()` in both outcomes, and `permissionBlocked` = denied with no rationale for the denied ones; `StartActivityForResult(BluetoothAdapter.ACTION_REQUEST_ENABLE)`, then `start()` on `RESULT_OK`; `ACTION_APPLICATION_DETAILS_SETTINGS` for the blocked case. Turning the switch on uses the same path as the `REQUEST_PERMISSION` fix when the permission is missing. Reset `permissionBlocked` when the availability is no longer `PermissionRequired`. `RecheckEffect` uses `LifecycleResumeEffect` and a `RECEIVER_NOT_EXPORTED` receiver for `BluetoothAdapter.ACTION_STATE_CHANGED`. The code string is `remember(phase.generation) { viewModel.code() }`, inside the `Open` branch. Copy:

| Name | Text |
|---|---|
| `connections_title` | Connections |
| `connections_intro` | Share one-time codes with your own computer over Bluetooth. Nothing goes over the internet. |
| `connections_pair_title` / `connections_pair` | Pair a device / Pair device |
| `connections_back` (description of the back button) | Back |
| `connections_cancel` (every dialog, and the shown code) | Cancel |
| `connections_close` (details) | Close |
| `connections_switch` (label of the switch) | Share with paired devices |
| `connections_pair_new_code` (after `Expired`, `Failed`) / `connections_pair_another` (after `Paired`) | New code / Pair another device |
| `connections_pair_needs_sharing` | Turn on sharing first. |
| `connections_pair_code_hint` | Enter this code in Veles on the other device. Only pair a device that is yours. |
| `connections_pair_countdown` | Expires in %1$s |
| `connections_pair_finishing` | Code accepted. Finishing… |
| `connections_pair_expired` | The code expired. Start again for a new one. |
| `connections_pair_failed` | Pairing didn't finish. If the device is already in the list, remove it first. Then start again. |
| `connections_pair_done` | Paired. Check that the other device shows %1$s. If it doesn't, remove it. |
| `connections_connected` / `connections_not_connected` | Connected / Not connected |
| `connections_none` | No paired devices yet. |
| `connections_setup_unfinished` | Setup not finished |
| `connections_type_computer` / `connections_type_watch` | Computer / Watch |
| `connections_fingerprint` / `connections_paired_at` / `connections_last_seen` / `connections_never` | Fingerprint / Paired / Last connected / Never |
| `connections_remove` | Remove device |
| `connections_remove_title` | Remove %1$s? |
| `connections_remove_body` | This device can't connect again until you pair it again. Fingerprint: %1$s |
| `connections_remove_body_connected` | Veles also asks it to remove this phone. This can take up to 10 seconds. |
| `connections_policy_title` | When codes may be sent |
| `connections_policy_unlocked` / `_unlocked_hint` | Phone unlocked / Safest. Codes wait until you unlock the phone. |
| `connections_policy_display` / `_display_hint` | Screen on / Also while the lock screen shows. |
| `connections_policy_always` / `_always_hint` | Always / Even when the phone is locked and the screen is off. |
| `connections_policy_always_title` / `_always_body` | Send codes while locked? / Anyone who can use a paired computer could see codes while your phone is locked. |
| `connections_policy_always_confirm` | Allow |
| `connections_trust_title` / `connections_trust_body` | Paired devices can't be read / No device can connect. To use sharing again, remove all pairings and pair your devices again. Nothing is removed until you choose to. |
| `connections_reset` | Remove all pairings |
| `connections_reset_title` | Remove all pairings? |
| `connections_reset_body` | Every paired device is removed from this phone and must be paired again. |
| `connections_fix_permission` / `_settings` / `_bluetooth` / `_start` | Allow nearby devices / Open app settings / Turn on Bluetooth / Start again |

- [ ] **Step 4:** Start an emulator (`homepc ensure`, `homepc emulator start`), then run, with `ANDROID_SERIAL` set to the emulator, `./gradlew connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.package=me.nagaev.veles.connections`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): add the connections screen`.

### Task 7: Entry points (tasks.md 2.3)

**Files:**
- Modify: `main/sharing/SharingCard.kt`, `main/common/ui/VelesBottomBar.kt` (route), `main/permissions/ui/PermissionsScreen.kt`, `main/permissions/ui/VelesPermissionsApp.kt`, `main/permissions/PermissionsActivity.kt`, `main/res/values/sharing.xml`, `test/sharing/TransportBoundaryTest.kt`
- Test: `androidTest/java/me/nagaev/permissions/ui/VelesPermissionsAppTests.kt` (full path under `androidTest/java`), `androidTest/permissions/OpenConnectionsTest.kt`

**Interfaces:**
- Consumes: `ConnectionsRoute`, `RecheckEffect`, `ACTION_OPEN_CONNECTIONS`.
- Produces: `Routes.CONNECTIONS = "connections"`; `SharingCard(onOpen: () -> Unit)`; `PermissionsScreen(..., onOpenConnections: () -> Unit = {})`; `VelesPermissionsApp(..., openConnections: Flow<Unit> = emptyFlow())`.

- [ ] **Step 1: Write failing tests.**
  - `VelesPermissionsAppTests`: `sharingCardHasOneActionAndNoButtons` (the card node has a click action with the label "Open Connections"; no "Turn on" or "Stop sharing" text) and `bottomBarHasThreeItems`.
  - `OpenConnectionsTest`, launching the real `PermissionsActivity` (Hilt works in the app process): `cardOpensConnectionsAndBackReturns` (no bottom bar on Connections); `intentOpensConnections` for a cold start with the action; `newIntentOpensItOnce` (send the action twice to a running activity: one Back leads to Home); `recreateDoesNotReopen` (open by intent, Back, `scenario.recreate()`: Home stays); `historyIntentIsIgnored` (cold start with the action and `FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`: Home); `intentOnConnectionsKeepsTheScreen` (select `Always` so that its confirmation shows, send the action: the dialog still shows; then cancel it).
- [ ] **Step 2: Implement.** The activity holds a `Channel<Unit>(CONFLATED)`; it sends from `onNewIntent`, and from `onCreate` when `savedInstanceState == null`, the action matches and the intent has no `FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`. `VelesPermissionsApp` collects it in a `LaunchedEffect` and, unless the current route is already `Routes.CONNECTIONS`, navigates with `popUpTo(startDestination)` and `launchSingleTop`. `SharingCard` becomes a clickable `Card` with title, lines and a chevron, calls `RecheckEffect { SharingState.recheck(context) }`, and loses its buttons. Remove `sharing_start` and move the use of `sharing_stop` to the notification only. Add `connections_open` "Open Connections".
- [ ] **Step 3:** Run `./gradlew testDebugUnitTest --tests "*TransportBoundaryTest"` and, on the emulator, `connectedDebugAndroidTest` with `-Pandroid.testInstrumentationRunnerArguments.package=me.nagaev.permissions.ui` and then `...package=me.nagaev.veles.permissions`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(android): open connections from Home and the sharing notification`.

### Task 8: Pairing and removal through the real parts (tasks.md 3.1)

**Files:**
- Test: `androidTest/connections/ConnectionsPairingRemovalTest.kt`

- [ ] **Step 1: Write the test** with `createAndroidComposeRule<ComponentActivity>()`, `ConnectionsRoute`, and an `AndroidDesktopSharing` whose `SharingRuntime.Live` holds a real `PairingControl` over `PairingWindow({ now })` and a real `PeerRevocationCoordinator` over a `TrustRepository` and a recording `PeerSessions`. The fakes are written in this file: `FailingStorage : TrustStorage` keeps a `TrustSnapshot?` in memory and throws `IllegalStateException` from `transaction` while `broken`; `reset()` sets the snapshot to null and `broken` to false. `MemoryKeyStore : IdentityKeyStore` holds a nullable key; `generate()` makes a new `P256.generate()` key and returns its uncompressed point as hex, `publicKey()` returns it or null, `delete()` clears it. (The fakes of `PairingInstrumentedTest` are private and cannot drop their key.) Set `SharingState.update(Advertising)`; restore `Disabled` and `detach()` afterwards.
  - `codeOnScreenIsTheWindowsCode`: tap Pair; the shown digits equal `window.codeBytes()`; advance `now` by 300 000 ms, then `composeRule.waitUntil(5_000)` for the expired text, since the countdown loop runs in the view model on the real main dispatcher: no code node, "The code expired." shown, `codeBytes()` throws.
  - `cancelClosesTheWindow`.
  - `removingOneOfTwoSameNamedDevices`: two records with one name; remove the second through details and confirmation: the repository keeps only the first, `closePeer` was called with the second id only, and the list shows one entry.
  - `resetRestoresPairing`: `broken = true`: error shown, Pair disabled; confirm the reset, `waitUntil` the error is gone: Pair is enabled and `peers()` is empty.
  - `readableAgainNeedsNoReset`: `broken = true`, error shown; `broken = false` and `SharingRuntime.changed()`: `waitUntil` the devices are listed and no reset node exists.
- [ ] **Step 2:** Run it on the emulator as in Task 6. Expected: PASS. A failure here is a defect of Tasks 1 to 7: fix it there.
- [ ] **Step 3: Commit** `test(android): cover pairing and removal through the connections screen`.

### Task 9: Documentation (tasks.md 3.2)

**Files (repository root):**
- Create: `docs/dev/specs/connections-screen.mdx` (copy the form of `docs/dev/specs/sharing-card-copy.mdx`)
- Modify: `docs.json` (entry after `docs/dev/specs/sharing-card-copy`), `docs/dev/specs/sharing-card-copy.mdx` (card name), `docs/android.md` (package table, navigation, a short "Connections" section with the facade and the change counter), `docs/otp-06-transport.md` (lines on the card), `docs/otp-11-debug-controls.md` step 3, `docs/otp-12-gate-b-runbook.md` (two mentions of the card), and only the Purpose text of `openspec/specs/sharing-card-copy/spec.md` and `openspec/specs/ble-sharing-availability/spec.md` (deltas cannot change it: new card name; the card has no buttons; the checks also run again while a screen is visible)

- [ ] **Step 1:** Write them. The wrapper imports `/openspec/specs/connections-screen/spec.md`, which exists only after the archive step, so the site check can pass only then; note this in `apply.md`.
- [ ] **Step 2:** `git add` the new page and run `python3 docs/checks/check_site.py --root .`. Expected now: at most the one finding on the missing `connections-screen` spec; after archive: none.
- [ ] **Step 3: Commit** `docs: describe the connections screen`.

### Task 10: Full checks (tasks.md 3.3)

- [ ] **Step 1:** From `android/`: `./gradlew detekt lintDebug testDebugUnitTest releaseHookGuard`. Expected: BUILD SUCCESSFUL. A forbidden-string hit is fixed by rewording the new copy, never by editing the list.
- [ ] **Step 2:** On the emulator: `./gradlew connectedDebugAndroidTest`. Expected: all pass.
- [ ] **Step 3:** Commit fixes, if any, as `fix(android): …`.

### Task 11: Device run (tasks.md 3.4)

**Files:** Create `docs/evidence/otp16-connections/README.md` and screenshots beside it.

- [ ] **Step 1:** `homepc ensure`; build the fixture APK (`docs/android.md`, "Build inputs and signing fixture"); on the OnePlus 6T and the NE2215 compare the signing certificate with the installed `me.nagaev.veles.otp23`, then `adb -s <serial> install -r`. Note the sharing state before the run.
- [ ] **Step 2:** On both phones, record the observed result of each: turn on with the permission missing, denied once, denied twice (settings action), and granted; Bluetooth off and on through the action and through quick settings; Pair, countdown, cancel, expiry after 300 s; a screenshot attempt while the code shows (must not contain it); notification tap from another app, with the app closed, and Back; stop from the notification; each policy, kept after a force stop; TalkBack reading the switch, the state, the code and a device.
- [ ] **Step 3:** With a computer: the development extension and native host on the Mac (`homepc --host mac status`, `docs/otp-10-physical-runs.md`), or on the Windows PC when the Mac is not reachable. Pair with the code from the Connections screen; compare the fingerprint on both sides; see the device connect and disconnect in the list and in the notification count; remove it while connected (both sides forget), pair again, remove it while not connected and while sharing is off; confirm that the computer cannot reconnect. When no computer can be reached, park as `task-run` says; do not report this step as done.
- [ ] **Step 4:** Screenshots for review: Home card; Connections off, running with a device, each problem state, expired, details, removal dialog, unreadable trust if it can be shown without deleting data (else from the Compose test), at the phones' own sizes and once at 320 dp with font scale 2.0 (`wm size`, `wm density`, `settings put system font_scale`; reset all three afterwards). No code, account name or device address may be visible.
- [ ] **Step 5:** Restore the state noted in step 1, remove the test pairings, run `homepc session end`. Commit `docs: record the OTP-16 device run`.
