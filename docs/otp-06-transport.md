# OTP-06 Android peripheral transport

## Scope and operation

The **Connections** screen, which the Home **Desktop Sharing** card opens, requests
Nearby devices permissions and starts the service from a visible action. The service immediately
promotes itself to a `connectedDevice` foreground service. Starting with
`startService` from the visible activity avoids an outstanding
`startForegroundService` obligation if prerequisites disappear before promotion.
The foreground notification opens Connections and provides **Stop sharing**.

The enabled preference and actual availability are separate: an enabled but
unavailable transport offers retry and disable. Android may restore a killed
sticky service while the preference remains enabled; restoration rechecks all
prerequisites. Force-stop, reboot, or an explicit failure does not promise an
automatic restart: reopen Home and retry. When the process later starts again
with the preference still on and no service running, the card says that the
Bluetooth service is not running and how to start it again; the restart stays
manual. Disable clears intent and closes all advertising, links, queues and
reassembly state. The server
registers its use of a link when the central turns on notifications, because
Android otherwise ignores its disconnect. Disable therefore ends the radio link
of every central that finished setup, also when Bluetooth goes off and its
scan-only mode stays on. A link can stay when its central never turned on
notifications, because the phone cannot tell it from a client of another app,
and when another app on the phone registered it too. No Veles service or data
path remains on such a link. A link that another app uses without registering it
ends together with Veles. Capability/permission failures are explicit. There is no scan,
location, bonding, or network requirement.

## GATT contract

Use the frozen UUIDs and properties in `protocol/docs/veles-v1.md`, section 9.
Clients must negotiate MTU >=185, then enable notifications through the notify
characteristic's CCCD before sending records. Setup must complete within five
seconds. The ninth client is refused; reads, prepared writes, execute writes,
write-with-response, invalid offsets and invalid CCCD values are rejected.

Records are 1..4096 bytes with uniform four-byte fragment headers. A frame never
exceeds `min(MTU − 3, 512)` bytes (the ATT attribute maximum; fragmentation profile
revision 2, OTP2-GAT-010), so non-final payloads are exactly `min(MTU − 3, 512) − 4`
bytes (`MTU − 7` up to MTU 515, 508 above) and the final fragment carries exactly the
remainder; this holds in both directions. Revision 1 required 513/514-byte frames at MTU
516/517, which Android cannot send; see
[`otp-23-contract-alignment.md`](otp-23-contract-alignment.md). Reassembly supports two incomplete transactions
and 8 KiB per peer, 16 and 64 KiB globally, matching the frozen fixtures. Senders
serialize one transaction per characteristic. Partial records expire after five
seconds of inactivity; repeated conflicting transaction starts disconnect only
the offending peer. Outbound queues hold at most 16 records/16 KiB per peer and
128 records/128 KiB globally, including in-flight records; overflow drops newest.
Notification stalls disconnect the affected peer after five seconds.

Copied binder ingress is separately bounded to 16 callbacks per admitted peer,
eight peers total. Rejected addresses cannot consume those budgets. Platform
callbacks are serialized on the main looper, and a closed adapter ignores late
callbacks from its own generation. Bluetooth loss and permission failures close
the adapter. Transport completion does not mean authentication or application
acknowledgement.

## Synthetic fixture

Only debug builds respond to complete bytes `56 45 4c 01`, with bytes
`56 45 4c 02`. At MTU 185 a complete request is the write-without-response value
`80 01 00 04 56 45 4c 01`; the response is independently fragmented on notify.
This is a transport fixture, not a protected protocol record or OTP. Release
builds discard completed records until the later protected-session integration.
The sharing package has no production OTP-handler dependency.

## Verification (2026-10-25)

- `JAVA_HOME=/home/dev/.jdk/zulu21 ./gradlew testDebugUnitTest` passed, including
  production-receiver consumption of the shared fragmentation fixtures,
  queue/capacity/timeout tests, and Robolectric adapter/service tests.
- `./gradlew spotlessCheck detekt lintDebug` passed with that JDK; Android lint
  reports warnings, not errors. The CI raw `android.util.Log` guard passed.
- Debug APK, instrumentation APK and R8-minified unsigned release APK assembled.
- Inspected the **built release APK** using `apkanalyzer manifest print`:
  sharing adds only `BLUETOOTH_CONNECT`, `BLUETOOTH_ADVERTISE`,
  `FOREGROUND_SERVICE`, and `FOREGROUND_SERVICE_CONNECTED_DEVICE`; optional BLE
  feature; non-exported service with connected-device type (`0x10`). No Bluetooth
  scan or location permissions. Existing dependency-contributed WorkManager
  permissions remain present.
- (Historical, at OTP-06.) Physical OnePlus 10 Pro, Android 15: installed debug and test APKs;
  `SharingManifestTest` and `SharingLifecycleTest` passed. The latter launches a
  visible activity, starts the real service, waits for the real advertising
  callback, then stops and waits for disabled state. Raw instrumentation status
  was success (`0`), not an assumption skip. `adb install -r -g` provided test
  runtime grants because this phone blocks `pm grant`.
- Mobile UI hierarchy automation was unavailable on this phone; a screenshot
  confirmed the Home transport card. Full BLE central round trips, two-client
  hardware concurrency, and radio interruption matrices are not claimed by this
  smoke test; native-central integration belongs to OTP-23 and later gates.
- Initial PR CI exposed four existing permission-screen tests whose lazy-list
  controls were pushed out of the composed viewport by the new top card. The
  transport card now follows permission setup, preserving onboarding priority
  and the existing initial viewport; subsequent local JVM and lint checks passed.

## Requested final review

Local Claude Code accepted and used **`claude-opus-5-5`** for the whole-change
review. Its blocking findings were addressed:

- C1: two concurrent reassembly transactions and cap-before-allocation, covered
  by a regression observed failing before the fix and the shared fixtures.
- I1: visible normal-service start followed by immediate promotion, so an early
  failure does not leave an AMS foreground-start obligation.
- I2: expose persisted enabled intent separately from actual availability, with
  unavailable-restore and destruction tests.
- I3: thread-safe admission check before copying/budgeting ingress; rejected-peer
  flood regression.
- I4: subscription as well as MTU setup deadline; MTU-only timeout regression.
- I5: adapter tests for late callbacks, capacity, setup expiry, invalid operations,
  notification-failure isolation and rejected ingress, plus service and fixture
  coverage. A full platform/radio interruption matrix remains later-gate work.

Deferred non-blocking review notes: tracked in issue #120 and closed or given an owner in
[Follow-up hardening (#120)](#follow-up-hardening-120).

## OTP-23 follow-up (2026-10-26)

The physical desktop runs found one transport defect (the 514-byte notification crash at MTU
517) and exercised two #120 items. Outcomes, all with tests:

- Fragment frames are capped at `min(MTU − 3, 512)` bytes in both directions; the cap is the
  normal behavior now, not an opt-in debug flag.
- **#120 M3 fixed:** a repeated `STATE_CONNECTED` for an admitted client no longer cancels its
  healthy link; capacity refusals still cancel only the refused client.
- **#120 M4:** MTU-before-CCCD was observed on Windows and macOS and is kept; CCCD before MTU
  is still rejected and covered by a test.
- The remaining items are resolved in [Follow-up hardening (#120)](#follow-up-hardening-120).
- Debug-only synthetic fixtures gained an opt-in unsolicited push for background-delivery
  validation; it is unreachable in release builds (inspection in the alignment document).

## Follow-up hardening (#120)

| Item | Resolution | Check | Owner of what remains |
| -- | -- | -- | -- |
| M1 receiver export and Bluetooth off | The Bluetooth state receiver is not exported; the service ends once the adapter is off, and its advertisement ends with it also when the radio stays on for scanning | `SharingServiceTest`, instrumented `BluetoothStateReceiverTest` | none |
| M2 ingress cleanup | `PendingIngress` owns every copy that waits for the main looper; closing the server erases it and frees its slot. The payload bound is 8 × 16 × 512 = 65,536 bytes, excluding object overhead | `PendingIngressTest`, `IngressBudgetTest`, `SharingGattServerTest` | none |
| M3 duplicate connected callback | Fixed in OTP-23 (#123) | `SharingGattServerTest` | none |
| M4 CCCD/MTU ordering | MTU before CCCD kept, decided in OTP-23 (#123) | `SharingGattServerTest`, OTP-23 captures | none |
| M5 late advertising success | A success reported after close stops that server's own advertisement and publishes nothing | `SharingGattServerTest` | stale callbacks on hardware: unit tests only |
| M6 two centrals | Scoped synthetic baseline in OTP-23 (#123) | OTP-23 adjudications | protected repeats: #101, #102 |
| M7 release permissions | `:app:releasePermissionGuard` compares the merged release manifest with an exact list | run with `:app:releaseHookGuard` | none |
| M8 dependency boundary | `TransportBoundaryTest` holds the exact references between the transport packages and the rest of the app | JVM unit tests | the reviewed protected-delivery task edits its lists |
| Native-central interop | Evidenced in OTP-23 (#123) | OTP-23 matrix | production host: #94, #102 |
| Ninth-client refusal under real radio load | Not run | unit test of the refusal | #102, #101 |
| Lifecycle and radio cases | Bluetooth off, permission loss, stop while starting and restoration ran on two phones and were accepted within the limits of the [adjudication](evidence/otp06-hardening/adjudication.md) | [evidence](evidence/otp06-hardening/) | the central's link: ended, see [Link release](#link-release-208); stale callbacks on hardware and repeats under protected load: #102 |

**Changing the release permission list:** `releasePermissions` in `android/app/build.gradle.kts`
names every permission of the merged release manifest. A library update that adds one fails the
guard; find the declaring library in the manifest merger report before adding the name. Scan,
location and internet permissions are never added.

## Link release (#208)

Closing the GATT server does not end a link that the central opened: Android's
`GATT_Disconnect` drops a link only for an app that holds it, and
`gatt_update_app_use_link_flag` records that hold for a server only when the app
calls `connect`. The server now calls `connect(device, false)` at the central's
first CCCD write, and not at the connection, because a hold on a link that has no
Veles use would let Stop cut another app's central.

| Run | Result | Evidence |
| --- | --- | --- |
| Stop, two phones, twice | the central saw the disconnect after 2.1 s and 1.4 s | [stop](evidence/ble-link-release/f9c01af/stop/) |
| Bluetooth off with scan-only mode on, twice | disconnect after 2.1 s and 2.2 s, adapter in `BLE_ON` | [bluetooth-off](evidence/ble-link-release/f9c01af/bluetooth-off/) |
| A refused central, twice | disconnected about 1.1 s after the MTU exchange, on its CCCD write, which failed with status 133 | [refused](evidence/ble-link-release/f9c01af/refused/) |
| A central without Veles use, twice | stayed connected for 15 s | [other-central](evidence/ble-link-release/f9c01af/other-central/) |
| Windows with Chrome | Stop shows as a lost connection, a new connect works, a removal completes from either side | [desktop](evidence/ble-link-release/f9c01af/desktop.md) |

One run of each two-phone case was repeated at the final code ([09498b3](evidence/ble-link-release/09498b3/)).

Not shown: other phone models, a real second app that serves a central, a link
that such an app shares with Veles, and macOS. The text of the sharing card was
fixed by #211; its states are recorded in
[card.txt](evidence/ble-link-release/f9c01af/card.txt).
