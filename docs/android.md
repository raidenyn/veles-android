# Android app architecture and flows

The Android app node. `android/` is an independent Gradle build (`settings.gradle.kts` includes `:app`,
the test-only `:system-tests` and the `../rust` build); the repository-root `./gradlew` forwards to it for the common commands. The
agent contract and commands live in [`android/AGENTS.md`](../android/AGENTS.md); this page holds the
architecture, flows and testing detail that used to live there.

## Architecture Overview

Veles is an Android app of one module, `:app` (minSdk 33), that intercepts bank OTP notifications, extracts the
OTP code, amount and merchant, then re-presents the OTP as a concise notification with a one-tap "Copy"
action.

### Core Flow

```
Incoming notification
  → NotificationListener (NotificationListenerService)
      → CompositeMessageHandler
          → RegexMessageHandler (one per bank, configs loaded from Room DB)
              → DeliveringOtpMessageHandler — local path first, then desktop delivery
                  → UserNotifierOtpMessageHandler — posts simplified notification
                      → CopyDataReceiver (BroadcastReceiver) — copies OTP to clipboard on tap
                  → DesktopDeliveryCoordinator — buffers the OTP while sharing is enabled
```

If a handler returns `ACCEPTED`, the original notification is cancelled and the chain stops. Otherwise
`FILTERED` is returned and the next handler is tried.

`NotificationListener` accepts injected `MessageHandler` and `NotificationStatePreferences` via its
constructor (defaulting to production instances), which enables mocking in tests without an Android
runtime.

A failure in the desktop path is logged by its class name and changes nothing on the phone.

### Desktop delivery buffer

While sharing is enabled, `delivery/DesktopDeliveryCoordinator` keeps matched OTPs for a paired desktop.
A paired computer can pull them over the protected session; `delivery/OtpPullHandler` answers each pull
in one of three ways:

- **Events:** the live events, or none, when the policy allows the transfer.
- **Blocked:** a `phone_policy_state` record with the policy and the phone state, and no event.
- **Disabled:** the session is closed while sharing is disabled.

A pull and an acknowledgement remove nothing from the buffer, so a lost answer is repaired by the next
pull. Gate B is still open; the owner allows release builds to pair and send codes before it is accepted, as
the app is not used or published yet.

A new event is also pushed, without a request, to every full session that is open at that moment and that
the policy allows. `delivery/PushFanOut` keeps one `PushSession` per session, so a slow or dead computer
holds back no other:

- The session's queue holds event ids only, at most 16, with one unanswered push at a time.
- Policy, phone state and expiry are read again directly before the record is encrypted, inside the
  session's own step. A `phone_policy_state` report precedes the first push and every change of policy or
  phone state.
- An `event_ack` settles the push. Without one within 10 seconds the phone sends it again, at most three
  times, and then drops it. The session stays open.
- A lost push or acknowledgement breaks the record sequence: the side that receives the next record ends
  the session. The phone's end does not drop the Bluetooth link, so the computer also ends a session on a
  repeated push, on a refresh that stays unanswered after an acknowledgement, and after 180 seconds of
  silence. It then reconnects, and its pull brings the events that are still live.
- A removal of the computer waits until no push of its session is unanswered.

- **Limits:** at most five events, each for at most ten minutes, in memory only. A full buffer drops the
  oldest event, and the same message offered again is not added.
- **Cleared** when sharing is disabled and when the process ends. Bluetooth being off keeps it.
- **Policies**, stored as `delivery_policy` in the settings: `UNLOCKED_ONLY` (default; display on and
  unlocked), `DISPLAY_ON` and `ALWAYS`.
- **Checked before each transfer:** `recentEvents()` and `event(id)` read the policy and the phone state
  at the moment of the request and answer `Disabled`, `Blocked` or `Eligible`.

Debug builds have two shell-only commands: `me.nagaev.veles.debug.DELIVERY_STATUS` and
`me.nagaev.veles.debug.DELIVERY_POLICY` (string extra `policy`: `unlocked_only`, `display_on` or
`always`). Their results hold no code, merchant or amount.

```bash
adb shell am broadcast -n me.nagaev.veles.debug/me.nagaev.veles.debugprobe.DeliveryDebugReceiver \
  -a me.nagaev.veles.debug.DELIVERY_STATUS
```

To test a loss on real hardware, `me.nagaev.veles.debug.DROP_NEXT` (string extra `record`: `push` or `ack`),
sent to the same receiver, loses exactly one outbound `push_event` or inbound `event_ack`. It reads only the
plain record header and reports success to the sender. It is refused until sharing was first switched on; after
sharing is switched off again it is still accepted and drops the first matching record of the next session.

`me.nagaev.veles.debug.DELIVERY_TIMES`, sent to the same receiver, prints one line with the phone's wall
and monotonic time, the policy, the screen state and, for each buffered event, a short id with its arrival
and expiry in monotonic milliseconds. It answers while delivery is blocked and reports `times disabled`
while sharing is off. `me.nagaev.veles.debug.DROP_IDENTITY_KEY` deletes the installation's identity key and
answers `identity key dropped` or `identity key missing`. The trust data is then unusable until the pairing
data is deleted and the devices pair again.

### Bank Handler Configuration

Bank configs live in a Room database (`bank_handler_configs.db`, entity `BankHandlerConfig`).
`BankHandlerDatabase.SeedCallback.onCreate` inserts the initial UOB Thailand entry on first install.

`RegexMessageHandler` uses three regexes per bank:

- `otpRegex`: group 1 = OTP id/prefix, group 2 = OTP value
- `moneyRegex`: group 1 = currency code, group 2 = amount
- `merchantRegex`: group 1 = merchant name

All three must match for the message to be `ACCEPTED`.

### Test Screen

The app has a built-in test harness for validating handler configs without a real bank SMS:

1. `TestScreen` lets the user type a notification text and tap "Send".
2. `TestNotificationSender` posts it as a notification on channel `VelesTestChannel`.
3. `NotificationListener.onNotificationPosted` intercepts it, runs the handler chain, then writes the
   result to the singleton `TestResultFlow.current`.
4. `TestViewModel` observes `TestResultFlow` and updates `TestState.lastResult`, which the UI renders as
   a "Matched ✓" or "No match" badge.

`TestResultFlow` is reset in `TestViewModel.onCleared()` to prevent stale badges on re-entry.

`TestNotificationSender` also posts a `VISIBILITY_SECRET` verification probe (`postProbe`) for the
sensitive-notifications flow; the probe carries a random OTP-like code so the listener can tell redacted
from readable text. Verification (`PermissionsViewModel.verifySensitiveAccess`) resets `TestResultFlow`
(before posting and after the probe resolves) so the probe does not leave a stale badge on the Test
screen.

`MessageHandlingResult` carries the extracted `OtpMessage` (`otpMessage` field) when a template matches,
which the Test screen result card displays.

### Sensitive notifications (Android 15+)

On Android 15 (SDK 35)+, the OS redacts OTP/2FA content inside notifications before handing them to any
`NotificationListenerService`. Veles detects and grants the `RECEIVE_SENSITIVE_NOTIFICATIONS` access
entirely in-app:

- **Static detection** — `SensitiveNotificationsStatus.check()` combines the runtime permission
  (role-based grant) with the hidden AppOp (`unsafeCheckOpNoThrow`), returning `NotApplicable` below SDK
  35, `Granted(via = Role|AppOp)`, or `NotGranted`.
- **CDM watch-profile grant** — `CompanionAssociationService` drives `CompanionDeviceManager.associate`
  with `DEVICE_PROFILE_WATCH`, which is the only profile that carries the sensitive-notifications role.
  `IntentSenderLauncher` wraps the activity-result contract so the system's "pick a nearby Bluetooth
  device" dialog is launched from the `PermissionsActivity`. The returned grant is verified, not trusted.
- **Verification probe** — `TestNotificationSender.postProbe()` posts a `VISIBILITY_SECRET` notification
  with a random OTP-like code through the same test-notification pipeline the Test screen uses.
  `NotificationListener.onNotificationPosted` runs the handler chain;
  `PermissionsViewModel.verifySensitiveAccess` compares the text the listener saw against the text
  posted. Readable ⇒ `RedactionState.Readable`; redacted ⇒ `RedactionState.Hidden`; timeout ⇒ `Unknown`.
- **Merged state** — `PermissionsViewModel.mergedSensitiveState` combines the static grant with the live
  `RedactionState` into `SensitiveNotificationsUiState` (`NotApplicable`, `NotGranted`, `Verifying`,
  `Granted`, `GrantedButRedacted`, `Unknown`), exposed on `PermissionsState`.
- **Card-only UI** — `SensitiveNotificationsCard` (in `permissions/ui/components/`) renders only when the
  state is `NotGranted`, `Verifying`, `GrantedButRedacted`, or `Unknown`; it is absent on Android 14 and
  below and after a confirmed grant. The card offers companion pairing with a browser link to the pairing
  guide, a collapsible "More options" section (OEM redaction settings, Enhanced-notifications toggle,
  copyable adb command, and adb guide link), and a "Check now" verify button.

### Package Structure

| Package | Responsibility |
|---|---|
| `otp/` | `NotificationListener` service, `CopyDataReceiver` |
| `otp/handlers/` | `MessageHandler` / `OtpMessageHandler` interfaces, `RegexMessageHandler`, `CompositeMessageHandler`, `UserNotifierOtpMessageHandler` |
| `otp/config/` | `BankHandlerConfig` (Room entity), `BankHandlerConfigDao`, `BankHandlerDatabase` (with seed), `BankHandlerRepository` |
| `connections/` | `ConnectionsRoute`, `ConnectionsScreen`, `ConnectionsViewModel`, `ConnectionsState` |
| `sharing/` | `SharingService`, `SharingState`, the Home `SharingCard`, and the `DesktopSharing` facade over the running service |
| `delivery/` | `DesktopDeliveryCoordinator`, `OtpEventBuffer`, `DeliveryPolicy`, `PhoneStateSource`, `DeliveringOtpMessageHandler` |
| `pairing/` | OTP-10 SPAKE2 pairing window, admission, `PairingExecution`, enrollment session and activation |
| `permissions/` | `PermissionsActivity` launcher |
| `permissions/services/` | `PermissionProvider` per type (`ACCESS_NOTIFICATIONS`, `SEND_NOTIFICATIONS`, `RECEIVE_SENSITIVE_NOTIFICATIONS`), `SensitiveNotificationsStatus`, `CompanionAssociationService`, `SensitiveNotificationPermissionProvider`, `IntentSenderLauncher` |
| `permissions/viewmodal/` | `PermissionsViewModel` (StateFlow MVVM), `PermissionsState`, `PermissionsActions`, `SensitiveNotificationsUiState` |
| `permissions/ui/` | `VelesPermissionsApp` (NavHost), `PermissionsScreen`, `SensitiveNotificationsCard`, sub-components |
| `testing/` | `TestNotificationSender`, `TestScreen`, `TestViewModel`, `TestState` |
| `common/` | `NotificationStatePreferences`, `TestResultFlow`, `TestInputPreferences`, `VelesLinks`, UI theme, `TestTags` |

### Navigation

`VelesPermissionsApp` wraps a Compose `NavHost` in a `Scaffold` with a persistent bottom `NavigationBar`
(`VelesBottomBar` in `common/ui/`) with three destinations: `permissions` (Home, start), `bank-configs`
(Templates), and `test` (Test). `bank-config-edit?id={id}` is a full-screen route that hides the bottom
bar, and so is `connections`, opened by the Home Desktop Sharing card and by the sharing notification
(`PermissionsActivity.ACTION_OPEN_CONNECTIONS`). The theme is a static emerald/gold brand palette (`Colors.kt`/`Theme.kt`) derived from the launcher
icon; Material You dynamic color is intentionally not used. The gold "success" accent is mapped onto
`colorScheme.tertiary`.

### Connections

The Connections screen turns sharing on and off, pairs and removes devices, resets unreadable trust and
sets the delivery policy. The Home card only summarises the state and opens it.

The screen reaches the transport only through `sharing/DesktopSharing`; `TransportBoundaryTest` lists what
it may import. The facade uses the running service when there is one (`SharingRuntime.live`), and
otherwise an offline coordinator, so devices can be listed and removed while sharing is off.
`SharingRuntime.changes` is a counter: whoever changes something the screen shows bumps it, and the screen
reads again. Reads never bump it. A pairing code is read only for on-screen text, and the window is secured
against screenshots while it shows.

A phone holds at most eight connections. While another device was refused, the screen says: "8
devices are connected, the most that Veles supports. Another device was refused. Disconnect one to
connect it." See [Several phones and computers](otp-19-multi-peer.md).

### Testing Approach

- **Unit tests** (`src/test/`) use MockK; no Android runtime. Focus on `RegexMessageHandler` regex logic
  and `CompositeMessageHandler` dispatch.
- **Instrumented tests** (`src/androidTest/`) include Compose UI tests (`VelesPermissionsAppTests`) and
  `NotificationListener` service tests using `mockkStatic` to mock Android framework classes.
- `TestTags` in `common/ui/TestTags.kt` are the stable selectors for UI tests — keep them in sync when
  adding new UI.
- **`LockedPhoneTest`** replays the recorded locked-phone run through the app's own dependency graph on a
  simulated phone and takes the expected answers from the record.
- **Emulator tests of the ended app** (module `android/system-tests`) check what Android does to the app
  from outside: a force-stop, an ended process, a revoked permission and the lock screen. They are not part
  of `:app`, because its instrumented tests run inside the app's process and would end with it. They run on
  emulators only (they stop the app and change its permissions and the lock screen there, and leave it sharing with the
  permissions and the notification access granted) and use the
  installed debug app. Run them from `android/` with `./gradlew :system-tests:connectedDebugAndroidTest`;
  for a build with another app id add
  `-Pandroid.testInstrumentationRunnerArguments.app=<id>`. `./gradlew connectedDebugAndroidTest` from
  `android/` runs both modules, the root alias only `:app`. A class filter needs the task of its module,
  such as `:app:connectedDebugAndroidTest`: the other module does not have the class and fails.
  Whether and when Android restarts the app's service also depends on its memory level and on whether it
  counts the app as idle. So these tests fix the memory level to normal, and the crash test exempts the app
  from the idle limits for two minutes: Android 13 may otherwise put off or drop the restart. The test
  therefore does not show that Android always restarts the app. An exempt app may also start a foreground
  service from the background, so it does not show that an app without the exemption may.

### Adding a New Bank Handler

Insert a row into the `bank_handler_configs` Room database with the three regexes. For seeding at install
time, add an `INSERT` in `BankHandlerDatabase.SeedCallback.onCreate`. No new Kotlin classes are needed.

## Build inputs and signing fixture

Clean APK assembly needs rustup/cargo and NDK r29 (`rustJni` is a dependency of
`:app:assembleDebug`/`assembleRelease`); Node >= 22 is not needed for the APK on its own. The Android
consumer of the OTP-02 contract is `:app:protocolJvmTest`, which the root `./gradlew protocolCheck` runs.

The OTP-23 fixture debug identity is `android/config/android_keys/otp23-fixture.keystore`, with the local
Gradle init script `android/config/android_keys/fixture-signing.gradle`. The directory is git-ignored and
must be retained and backed up securely. Build the isolated fixture and its test APK with:

```bash
cd android && ./gradlew --init-script config/android_keys/fixture-signing.gradle assembleDebug assembleDebugAndroidTest
```

Keep the directory git-ignored; never commit key material or credentials. The signing policy itself lives
in [`android/AGENTS.md`](../android/AGENTS.md) and `.agents/rules/repo-signing-keys.md`.

Version name and code are injected at build time by the `androidGitVersion` plugin; see
[`docs/releasing.md`](releasing.md) for its `prefix` and `codeFormat`.
