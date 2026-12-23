## Context

`SharingService` owns one `SharingGattServer` per start. Platform callbacks arrive on binder threads; the server copies each value under a slot of `IngressBudget` and posts the work to the main looper. `close()` runs on the main looper, sets `closed`, removes all posted work and clears the budget.

Three gaps follow. Work that is removed, or that runs after `closed` is set, never reaches the `finally` that zeroes its copy. An advertising success after close is dropped without a stop. The state receiver is exported, although the system itself sends the broadcast.

The decisions on approach and scope are in `brainstorm.md`.

## Goals / Non-Goals

**Goals:** close M1, M2, M5, M7 and M8 of #120 with automated checks; record physical evidence for the lifecycle cases two phones can produce; leave every other item with a named owner.

**Non-Goals:** ninth-client refusal under real radio load and any repeat under protected load (#101, #102); erasing outbound queues differently; changing limits, the GATT profile or the service's user-visible states; erasing the platform's own callback array, which the app does not own.

## Decisions

### D1: `PendingIngress` owns waiting copies

A new class in the `sharing` package replaces `queuedInbound`, `QueuedInbound`, `inboundLock`, `queuedSeq`, `trackQueuedInbound` and `untrackQueuedInbound`.

```kotlin
internal class PendingIngress(private val budget: IngressBudget) {
    class Entry internal constructor(val id: String, val bytes: ByteArray, val tracked: Boolean, val admission: RecordAdmission)
    sealed interface Admission {
        data class Accepted(val entry: Entry) : Admission
        data object OverLimit : Admission
        data object Closed : Admission
    }
    fun admit(id: String, value: ByteArray, tracked: Boolean): Admission
    fun take(entry: Entry): Boolean
    fun close(): List<Discarded>   // Discarded(id, size) for tracked entries only
}
```

Rules:

- One lock guards the set of entries and the closed flag. `admit` checks the flag, acquires the budget slot and copies the value inside that lock, so there is no copy that close cannot see.
- `take` removes the entry and returns true once. From then on the posted block owns the copy, and its `finally` zeroes it, as today.
- `close` marks the registry closed, zeroes every waiting copy, releases its slot, empties the set and closes the budget. A second call returns an empty list.
- The lock order is registry, then budget. The budget never calls back.
- `BoundedAdmission` moves with the class. Releasing a slot after close stays harmless, because `IngressBudget.release` ignores an unknown id. A record that was already handed to the session host stays owned by the host, which erases it on shutdown.

`postValue` maps the result: `Closed` reports `server_closed` telemetry when tracked, `OverLimit` keeps the existing `ingress_limit` telemetry and `failClosed`. The posted block starts with `if (!pending.take(entry)) return@post`.

`postMalformed` and `postUnsupported` use a budget slot without a copy. They keep calling the budget directly; closing the budget frees those slots.

`SharingGattServer.close()` keeps its order: set `closed`, remove posted work, `pending.close()`, report the discarded tracked entries, then continue. Telemetry behaviour does not change: with diagnostics off no entry is tracked, so close reports nothing even when telemetry is switched on between arrival and close.

Alternative: walk the handler queue for the posted runnables. Rejected, because the queue has no public access and a callback that races with close would still be missed.

### D2: the bound is a constant

`IngressBudget` exposes `MAX_PAYLOAD_BYTES = PEERS * PER_PEER * GattTransport.ATTRIBUTE_VALUE_MAX`. A test asserts 65,536 and that the budget admits exactly 8 peers with 16 slots each. The comment names the constant and says that object overhead is excluded.

### D3: late advertising success

`onStartSuccess` posts to the handler directly, not through `post`:

- server open: publish `Advertising`, with the same exception mapping as `post`;
- server closed: call `stopAdvertisingQuietly()` and publish nothing.

`stopAdvertisingQuietly()` calls `advertiser?.stopAdvertising(advertising)` and ignores `SecurityException` and `IllegalStateException`; the second covers an adapter that is switched off between the read and the call. `close()` uses the same helper. The callback object belongs to one server, so a stop from an old server cannot end the advertisement of a new one. `onStartFailure` after close stays ignored.

A success that was posted before close and removed by it needs nothing more: close itself stops that advertisement.

### D4: receiver registration

`SharingService` registers with `RECEIVER_NOT_EXPORTED`. The action is a protected broadcast that `system_server` (uid 1000) sends, and the receiver reads the adapter state again instead of trusting the intent (except for `STATE_OFF`, see D8). The unit test reads the flag that Robolectric recorded. The instrumented test registers a receiver with the same flag, toggles Bluetooth through the shell and waits for the broadcast. It is skipped when the device has no adapter or the shell cannot toggle it, and it always restores the state it found.

### D5: release permission guard

`releasePermissionGuard` in `android/app/build.gradle.kts` takes the release variant's `SingleArtifact.MERGED_MANIFEST` as a file input, parses it with the JDK's DOM parser and fails with the missing and the unexpected names when any of these differs from the expected value:

- the names in `uses-permission` and `uses-permission-sdk-23` elements, as a set, against the 12 names listed in the build file;
- `SharingService`: `exported="false"` and `foregroundServiceType="connectedDevice"`;
- every other service has no `foregroundServiceType`.

`releaseHookGuard` depends on the task, so the CI job, the verify gate and local use pick it up without a change to a workflow or to `scripts/verify-commands.json`. The logic lives in a typed task class so that it holds no reference to the build script. Its negative cases are proven by adding a permission temporarily and watching it fail, which is how the existing guard is proven too.

### D6: dependency boundary test

`TransportBoundaryTest` is a plain JVM test over the `.kt` files of `src/main/java` and `src/release/java`. It finds every `me.nagaev.veles…` name outside the `package` line, comments included, since a false hit in a comment is cheap to fix.

- Transport packages: `sharing`, `session`, `pairing`, `trust`, `crypto`.
- From a transport file, a name must start with a transport package or be one of `R`, `BuildConfig`, `common.ui.TestTags`, `permissions.PermissionsActivity` (each also followed by `.` and a member).
- From any other file, a name in a transport package must be the pair (`permissions/ui/PermissionsScreen.kt`, `sharing.SharingCard`).
- A wildcard import of `me.nagaev.veles.*` is a violation on both sides.

The check is a function over (path, text) pairs, so the test also feeds it small violating samples and asserts that each one is found. The two source directories are added as inputs of the unit-test task, so a change in `src/release` cannot leave the test up to date. The test fails when it finds no transport file.

The test's KDoc says what the boundary is for: the reviewed protected-delivery task edits this list, and nothing else may.

### D8: tear down when the adapter is off, not while it turns off

Added after the first P1 run: the app's advertisement stayed registered in the radio's scan-only state, on `master`'s code too. Two causes. `getBluetoothLeAdvertiser()` returns nothing while the adapter turns off, so `close()` skipped the stop; the server now keeps the advertiser that started, which replaces D3's re-read. And the stack drops a stop sent in that state, after the platform already forgot the callback, so it cannot be repeated: no teardown of a running server happens during `STATE_TURNING_OFF`, whatever asks for it. `STATE_OFF` follows about 100 ms later and finishes it, as `Disabled` after a Stop and as `BluetoothOff` otherwise.

### D7: physical evidence

A new opt-in instrumented class, `SharingLifecyclePhysicalTest`, gives every role, in the style of `SharingInteropPhysicalTest`:

- `holdRealService`: starts the real `SharingService` from the visible activity in echo mode, and writes each availability change with a timestamp until told to stop;
- `holdCentralLink`: scans, connects, negotiates the MTU, subscribes, exchanges one synthetic record, then waits for the disconnect and writes every event;
- `stopWhileStarting`: from the visible activity, sends 20 start/stop pairs without waiting, waits until it is settled, holds that state for the scan until told to go on, then starts once more and waits for `Advertising`. `Disabled` alone does not mean settled, because it is also the initial value and the value after every stop. Settled means: `Starting` was seen at least once, the main looper is drained after the last stop, no `SharingService` runs, and `Disabled` then holds for 2 s. Any other state during the hold fails the test;
- `scanFindsNoPeripheral`: scans for 10 s with the service UUID filter and passes only when no result arrives. A missing scanner, a disabled adapter or `onScanFailed` fails it, and its file records the scan start and any error code.

`SharingService` is not exported, so all start and stop intents come from inside the app process.

Cases with the 6T as peripheral and the 10 Pro as central:

| Case | Action | Expected |
|---|---|---|
| P1 Bluetooth off while connected | switch Bluetooth off on the 6T after the exchange | `BluetoothOff`, service gone, the central sees the disconnect; after Bluetooth is on, Start reaches `Advertising` and a new exchange succeeds |
| P2 permission loss | revoke `BLUETOOTH_CONNECT` on the 6T while the app advertises | Android ends the process; no advertisement and no service that claims to advertise remain; the card asks for the permission; after a grant, Start works |
| P3 stop while starting | 20 start/stop pairs without waiting for `Advertising` | ends `Disabled`; the central's 10 s scan finds no advertisement; the next Start works |
| P4 restoration | end the app process with the service on | Android restarts the sticky service and it reaches `Advertising`, or the recorded result says that it did not and the manual Start works |

P2 and P4 end the process, so they use the installed app and `dumpsys`, not the instrumented peripheral. The evidence follows the format that #120 asks for. A committed folder, `docs/evidence/otp06-hardening/`, holds the raw captures of every run (JSON files, `dumpsys` excerpts, instrumentation output), failed runs included; a `manifest.json` with commit, APK hashes, certificates, phones, Android versions, clock offsets, actions with timestamps, return and callback codes and cleanup; a `SHA256SUMS` catalog; and an `adjudication.md` written by a fresh reviewer who did not run the cases. Bluetooth addresses and phone serials are replaced by role names or short hashes before commit.

Stale callbacks across server generations are proven in unit tests only; a phone cannot be made to deliver them on demand, and the record says so.

The central needs `BLUETOOTH_SCAN`. It comes from a manifest outside the repository, added by a Gradle init script to the debug build of the central phone only.

## Risks / Trade-offs

- [A vendor build sends the state broadcast from the Bluetooth uid] → the instrumented test and P1 show it on the devices at hand; a missed broadcast leaves the server open until its next platform call fails, as after a revoked permission.
- [A library update adds a permission and fails the release guard] → intended; the message names the permission and the list to edit.
- [The source scan misses reflection built from string parts] → accepted; it guards against accidental wiring, not against a hostile author.
- [Two phones cannot show nine-client radio load] → stays with #102, where it is already listed.

## Migration Plan

None. The change ships with the next app build and is reverted by reverting the commit.

## Open Questions

None.
