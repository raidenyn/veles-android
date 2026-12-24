## Context

`SharingService` owns the BLE server, the session host, one `PairingWindow` and one `PeerRevocationCoordinator`.
They exist only while the service runs, and only debug code can reach them. `SharingState` is the process-wide
object for the stored preference, the availability and the trust status. `SharingCard` on Home starts and stops
the service. The delivery policy is stored through `SettingsRepository`. Constraints are in the Outcome section of
`brainstorm.md`; the ones that shape the code most are the transport boundary test, "the code never enters a
view-model snapshot", and that every `TrustRepository` read is a write transaction.

## Goals / Non-Goals

**Goals:** the behaviour in `specs/`; one narrow path from the UI into the transport; logic testable without
Android, Bluetooth or a wall clock.

**Non-Goals:** sending OTPs; changes to `SessionHost`, `PhonePairingMachine`, the coordinator's order of
operations or the protocol; replacing the debug screen; automatic restart after Bluetooth recovery (OTP-20);
capacity messages (OTP-19).

## Decisions

### D1. One facade: `sharing.DesktopSharing`

The UI sees one interface in the `sharing` package:

```kotlin
internal enum class RemoveOutcome { REMOVED_BOTH, REMOVED_HERE, FAILED }

internal interface DesktopSharing {
    val enabled: StateFlow<Boolean>
    val availability: StateFlow<SharingAvailability>
    val trustStatus: StateFlow<TrustStatus>
    /** Grows whenever a peer, a session, the pairing window or the running service may have changed. */
    val changes: StateFlow<Long>

    fun start()
    fun stop()
    fun recheck()

    fun pairing(): PairingPhase
    fun pairingCode(): String?
    fun startPairing(): Boolean
    fun cancelPairing()
    fun dismissPairing()

    /** Throws [TrustException] when trust cannot be read. */
    suspend fun devices(): List<PeerSummary>
    suspend fun remove(peerId: String): RemoveOutcome
    suspend fun reset(): Boolean
}
```

`AndroidDesktopSharing(context, scope, offline)` implements it over `SharingState` and `SharingRuntime`. Hilt
provides it as a singleton from `connections/di`. The boundary test lists each name that `connections/`,
`PermissionsScreen` and the DI module may import. None carries an OTP.

### D2. `SharingRuntime`: the handle on the running service

A process object in `sharing/` with `live: StateFlow<Live?>` and `changes: StateFlow<Long>`. `Live` holds the
coordinator as `PeerOperations`, the `PairingControl`, and `cancelPairing: () -> Job`. The service attaches it at
the end of `sessionHost()` and detaches it in `shutdownSessions()`, after `BuildSessionExtensions.detach()`, which
stays first. Attach and detach also bump `changes`.

`changes` is bumped by: `ResettingTrust` after each successful `addPending`, `confirm`, `revoke`,
`markAuthenticated` and `resetIdentity`; the host's existing `onSessionClosed` callback; the pairing fingerprint;
attach and detach. Reads never bump, so a read triggered by a change cannot loop. `onSessionClosed` runs after the
generation is marked ended, so the next read already reports it as not connected.

`PeerOperations` (package `trust`) is the interface of the four existing coordinator methods: `peers`, `revoke`,
`removeMutually`, `reset`. The coordinator implements it; no behaviour changes. The debug `PeerManagement` stays.

### D3. Devices while sharing is off

When `live` is null, `AndroidDesktopSharing` uses one lazily created offline coordinator: a repository with a
reject-all `ActivationVerifier`, a `PeerSessions` with no sessions, the application scope, and
`SharingState::updateTrustStatus` for status and store failures. So an offline removal has the same order, sweep
and failure report as an online one.

`remove` and `reset` run in the application scope and the caller awaits them, so leaving the screen cannot cancel
them. Ownership can change while they run. After the operation, if `live` now holds another owner than the one
used, the operation runs once more on it. Both are idempotent.

That repeat alone misses a service that is still starting: `sessionHost()` caches the installation id in `warm()`
before it attaches. So `SharingRuntime.resets` counts the resets of the facade. Every reset, on the offline or a live
owner, adds one when it ends, also when it failed, and before it looks at `live` again. The service reads the count
before `warm()`, attaches, then compares, and refreshes its `LocalIdentity` when the count changed. Either the service sees the new count or the reset sees the
new owner, so a deleted id is never kept.

`remove` on an owner: `removeMutually(id)` (returns at once without a full session, else within 10 s), then
always `revoke(id)`. `REMOVED_BOTH` when the first call returned `REMOVED`, else `REMOVED_HERE`. A
`TrustException` gives `FAILED`; the coordinator has by then terminated the sessions.

**Trust status.** `SharingState.trustStatus` is latched today: only a completed reset publishes `OK`, although a
failure episode ends with the next successful transaction (`trust-store-failure-recovery`). Without a change, one
transient failure would offer a destructive reset for readable trust. So a successful `devices()` publishes `OK`,
with two limits. It does not when another failure was reported after the read began: `SharingState` counts the
reported failures and compares under a lock. And it does not after a failed `reset()` until a reset completes,
because the session host refuses every connection in that time even when the store can be read. The facade keeps that
flag; it sets it before the reset begins, since the coordinator publishes the failure before it throws, and clears it
only on success. When an operation ran on two owners, the last run decides whether it succeeded. A failed `devices()` publishes
`RE_PAIR_REQUIRED` itself, because each repository instance reports only once per episode. The UI therefore follows `trustStatus`, plus its own failed read.

### D4. Pairing phases

`PairingWindow` gains a snapshot taken under its lock. Its open, expiry and cancel behaviour does not change:

```kotlin
data class WindowEnd(val expired: Boolean, val atMillis: Long)
data class WindowSnapshot(val generation: Int, val remainingMillis: Long?, val end: WindowEnd?)
fun snapshot(): WindowSnapshot
```

`generation` grows on each `open`; `end` is null while a window is open and before the first. For expiry `atMillis`
is the deadline, not the time of the read.

`PairingControl(window, clock)` derives the phase on each read and stores only which generation was dismissed and
the fingerprint of one generation:

```kotlin
internal sealed interface PairingPhase {
    data object Idle : PairingPhase
    data class Open(val generation: Int, val remainingMillis: Long) : PairingPhase
    data object Finishing : PairingPhase
    data class Paired(val fingerprint: String) : PairingPhase
    data object Expired : PairingPhase
    data object Failed : PairingPhase
}
```

Order of the rules: window open → `Open`; no window yet, or this generation dismissed or cancelled → `Idle`; a
fingerprint for this generation → `Paired`; ended by expiry → `Expired`; ended by a verified confirmation less
than 30 s ago → `Finishing`; else `Failed`. The 30 s are the machine's inactivity limit
(`PairingLimits.requestInactivityTimeoutSeconds`). A late fingerprint turns `Failed` into `Paired`.

A fingerprint that arrives while a window is open belongs to an earlier one and is dropped here; its device still
appears in the list. A window that the debug screen opened goes through the same rules, since both share the one
window. A cancel closes the window, marks the generation dismissed and calls `host.cancelPairings()`. That call ends
later and closes the shared window again, so `startPairing()` is refused until it has finished. A cancel on the debug
screen bypasses `PairingControl` and shows as `Finishing`, then `Failed`; this is accepted, as release builds have no
such cancel.

`Paired` appears once the record is durable and both identities are authenticated, which is when OTP2-REC-011
allows the fingerprint. Activation may still be running; until the record is `ACTIVE` the device's row says that
setup is not finished.

The code is not part of a phase. The screen calls `pairingCode()` in the composition of the open window and keeps
the result in a `remember` keyed by `generation`. No state class, saved state or log holds it.

### D5. View model

`ConnectionsViewModel @Inject constructor(sharing: DesktopSharing, settings: SettingsRepository)` exposes one
`StateFlow<ConnectionsState>`. It reloads the device list when `changes` or `trustStatus` emits. A failed read gives
`Devices.Unavailable`. While an error is shown, a return to the screen and a tap on the reset action read the list
again, because nothing else would notice that the storage works again; the reset dialog opens only when that read
leaves the error in place, and any later successful read closes it. While the phase is `Open` or `Finishing` a loop reads the phase every second with `delay`;
otherwise nothing ticks. Destructive actions are two-step in the state (`confirm`), so a test can prove that
nothing happens before the confirmation. On `onCleared` a final phase is dismissed; an open window stays open.

### D6. Availability recheck

`SharingState.recheck(context)`: does nothing while `Starting` or `Advertising`. Otherwise it evaluates
`prerequisite`. A failing one is published when sharing is enabled or when a blocked state is shown already. When
none fails, `PermissionRequired` and `BluetoothOff` become `Disabled`; `Unsupported` and `Failed` stay, because
those came from a real attempt. It never starts sharing. Home and Connections call it on resume and on the
adapter-state broadcast while visible.

### D7. Navigation and notification

`Routes.CONNECTIONS = "connections"`, not in `topLevelRoutes`, so the bottom bar hides. The notification's content
intent has the action `PermissionsActivity.ACTION_OPEN_CONNECTIONS` with `SINGLE_TOP | CLEAR_TOP`. The activity
turns it into an event from `onNewIntent`, or from `onCreate` when there is no saved state, and the app navigates
with `launchSingleTop`, so Back leads to Home. It ignores an intent that Android delivers again from recent apps
(`FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`), and does nothing when Connections is already shown. The activity is exported; another app can at most open the screen.

The service updates the text when the number of distinct authenticated peers changes. The collector runs on the main
dispatcher and is cancelled before `stopForeground`, both on the main thread, so a late update cannot bring a removed
notification back.

### D8. UI

Composables in `connections/` take state and callbacks only; `ConnectionsRoute` adds the view model, permission and
Bluetooth launchers, recheck, and the secure flag. `FLAG_SECURE` is set while the phase is `Open` and cleared after.
After a denied permission request with no rationale left, the action becomes "Open app settings". Dialogs are
`AlertDialog`; the page is a `LazyColumn`, so it scrolls on small screens and with large fonts. Section titles are
headings, state lines are polite live regions, the countdown is not a live region, and the code is read digit by
digit. A device name comes from the other device: control and format characters are dropped, it is limited to one
line, and an empty name shows the device type. The removal dialog also shows the fingerprint, because two devices
may have the same name.

## Risks / Trade-offs

- [Removing a connected device waits up to 10 s for its answer, and its session lives that long] → the wait is
  bounded, the local record is deleted afterwards in every case, and the dialog says so.
- [Two Room instances on one file while the service starts during an offline action] → transactions serialize in
  SQLite, and the action is repeated on the new owner (D3).
- [OTP-14 edits `SharingService` in parallel] → this change adds a few lines at three places there and does not
  touch `SessionHost`.
- [New copy collides with a forbidden release string] → `releaseHookGuard` runs in the plan.
- [A code photographed or read over the shoulder] → unchanged protocol limits: five minutes, five attempts, one use.

## Migration Plan

None. No stored data changes; reverting the change restores the old card.

## Open Questions

None.
