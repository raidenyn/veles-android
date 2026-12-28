## Context

`web-extension/test/device-matrix/coverage.json` holds for each check of each device case the tests that show it, the reason why only a device can show it, an open fault, or `android`: "covered by the Android task". Eleven checks still have that mark. `brainstorm.md` has the outcome, the probes and what they taught; `probes/` has code that ran.

The unit tests of `:app` run on Robolectric or plain JVM. Its instrumented tests run on the API 33 emulator of `android / instrumented-tests`, inside the app's own process. Each of the actions in question ends that process.

## Goals / Non-Goals

**Goals:**
- Every Android check has a test in CI, or a stated reason why only a real phone can show it.
- What Android itself does is shown on the emulator.
- The expected results come from recorded runs or from Android's documentation, and each test names its record.

**Non-Goals:**
- Bluetooth over a radio, behaviour of one phone maker's Android, the redaction of codes by Android 15.
- Changes of product code, of the device tool or of case files.

## Decisions

### D1. What each kind of test shows

| Check on the phone | Robolectric or JVM | Emulator |
| --- | --- | --- |
| Lock policy | `LockedPhoneTest` (new): the recorded run | `LockedScreenTest` (new): real display and lock screen |
| Code expiry | `LockedPhoneTest`: at the recorded time, and over a deep sleep | none; ten minutes of waiting show nothing that Android does |
| A code waits for a computer | `LockedPhoneTest`: first pull | the code is held before each action |
| Sharing state after the app ended | `SharingServiceTest` (two new tests) | `AppEndedTest` (new) |
| New session | `MultiPeerIsolationTest` (exists), `SharingServiceTest` (new session host) | a new process, no held code |
| Notifications after the app ended | none; Android decides | `AppEndedTest` |

"The session ends and the next one is new" is shown in three parts. The process that holds the keys of the session ends (emulator). The service that starts again builds a new session host and cancels the old scope (Robolectric). A computer that connects again gets a new session (`MultiPeerIsolationTest`, exists). That Bluetooth ends the link of an ended process belongs to `stop-app`, which stays a device case.

### D2. Emulator tests in the module `android/system-tests`

Plugin `com.android.test`, `targetProjectPath = ":app"`, self-instrumenting, package `me.nagaev.veles.system`, sources in `src/main/java`. It has only the variant `debug` in the connected tests, uses only libraries of the version catalog and applies detekt with the shared configuration. Spotless covers it through the glob of the root.

- `./gradlew connectedDebugAndroidTest` from `android/` runs `:app` and this module. Both use the same emulator and install the same app, so `:system-tests` runs after `:app` (`mustRunAfter`), also in a parallel build. The command of CI stays as it is.
- The tests get shell rights from `UiAutomation`. `Phone` is the only class that knows commands; the tests read like the recorded rows.
- The app id is the instrumentation argument `app`, with the default `me.nagaev.veles.debug`, because a build with the fixture identity has another one.
- The tests run on emulators only. On other devices they are skipped (`assumeTrue`), because they stop the app and change its permissions and the lock screen. In CI none may be skipped; the evidence of the change records the count.
- A class filter needs the task of its module: with the unqualified task the other module gets it too, does not have the class and fails. The documented command in `android/AGENTS.md` changes to `:app:connectedDebugAndroidTest`.
- The root alias `./gradlew connectedDebugAndroidTest` still runs only `:app`. The documentation says so.

Alternatives: see `brainstorm.md`.

### D3. State before, action, state after

Each emulator test starts with a force-stop, grants the permissions, turns sharing on through the screen and posts two notifications as another app: a bank code, which Veles accepts and replaces by its own, and "Your statement is ready", which it leaves. Before the action it asserts one held code, a running sharing service, Veles's own notification and the other app's notification. Only then does "gone" or "still there" mean something.

| Test | Action | Expected | Record |
| --- | --- | --- | --- |
| `forceStopEndsSharingUntilItIsStartedAgain` | `am force-stop` | old process gone, sharing off, no held code, own notification gone, the other stays; after "Start again" sharing runs, still no old code, and a new code is held | `P.force-stop` |
| `aCrashedAppSharesAgainInANewProcess` | `am crash` | sharing runs in a new process without a tap, no held code, both notifications stay, a new code is held | `P.process-ended-in-session` |
| `aRevokedPermissionEndsSharingUntilItIsGranted` | `pm revoke … BLUETOOTH_CONNECT` | old process gone, sharing off, no held code, both notifications stay; after the grant and "Start again" sharing runs and a new code is held | `P.permission-revoked-in-session` |
| `aCodeWaitsBehindTheLockScreen` | display off, on, lock screen dismissed | blocked, blocked, eligible; one held code throughout | `P.locked-default-policy` |

The records are in `docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/phone-cases.md` and `locked/`. That a force-stop removes an app's own notifications is not in the record; it is Android's behaviour, seen in the probe, and the device case checks only the bank's notification.

"Stays off" needs care, because Android tries to start a sticky service again 1 s or more after its process ended. After a revoked permission the tests wait until the service has no record in `dumpsys` any more: Android made its attempt, and the service ended itself. A grant before that moment could let sharing come back by itself. After a force-stop there is no record and no attempt. Then the app is opened, must offer "Start again", must not share, and shares only after that tap. The probe of 2026-12-28 showed this order: the record was there after the revoke, gone 1.1 s later, and absent after the force-stop.

The statement has the name of the test as its tag, so that a notification left by another test does not count.

Waiting: `await(state) { read }` repeats a read, each one a command on the phone, until it gives a value or 60 s are over, then fails with the name of the state. There is no sleep. The bound allows for Android's restart delay of up to 11 s on a slow machine. `UiAutomation.waitForIdle` follows a tap, so that the same tap is not repeated before the screen changed.

Settings that the tests change: `hide_error_dialogs` (a crash dialog would hold the process) and the lock screen (`locksettings set-disabled`). An `@After` puts back the values read before, also when a test fails, and wakes and unlocks the display.

The state of the delivery is read from the debug receiver `DELIVERY_STATUS`, which exists. It prints counts and the policy, never a code.

### D4. The table

The field `android` leaves `Row`, `FIELDS`, `automated` and the messages. Tests are added as follows. "Restart", "crash", "revoke" and "lock" are the tests of D3; "new host" and "no permission" are the new ones in `SharingServiceTest`; "new session" is `MultiPeerIsolationTest`: "a computer that connects again gets a new session".

| Case, check (from 0) | Added tests | Left for a device |
| --- | --- | --- |
| `force-stop` 0 | restart, new host, new session | – |
| `force-stop` 1 | restart | – |
| `process-ended` 0 | crash, new host, new session | – |
| `process-ended` 1 | crash | – |
| `permission-revoked` 0 | revoke, no permission, new host, new session | – |
| `permission-revoked` 1 | revoke | – |
| `locked-default-policy` 0, 1 | recorded run, lock | – |
| `locked-default-policy` 2 | recorded run, deep sleep; `connector-pull.test.ts`: "empties the list when the lifetime passes" | – |
| `pull` 0 | first pull | – |
| `radio-pull` 0 | first pull | unchanged |
| `stop-app` 0 | restart | "Bluetooth must end the link of a stopped app" |
| `stop-app` 1 | restart | unchanged |
| `kill-open` 2, `kill-scheduled` 2 | restart | "the phone must advertise again after its app starts" |
| `kill-host` 0, `kill-open` 1, `close-host-killed` 2, `close-port` 2, `close-shutdown` 2, `close-tab` 1, `reconnect` 0 | new session | unchanged |
| `delivery` 0 | `DeliveryRecordsTest`: "offer to acknowledgement" | "the radio carries the code" |
| `pair-phones` 0 | `ConnectionsPairingRemovalTest`: `codeOnScreenIsTheWindowsCode`; `pairing/PairingInstrumentedTest`: `enrollment_activates_matching_records_on_the_device_core` | "the pairing runs over the radio" |

The other cases check the page, the browser or the host and have no Android side beyond these rows. `force-stop`, `process-ended`, `permission-revoked`, `locked-default-policy` and `pull` become automated and enter the list in `docs/device-runs.md`.

### D5. The record as a test input

`LockedPhoneTest` reads `locked/run.json`. The Android root build publishes the path like the protocol fixtures (`extra["lockedPhoneRun"]`), `app/build.gradle.kts` declares it as an input of the unit tests and passes it in the system property `veles.lockedPhoneRun`. This is one more access outside `android/`, so the change extends the list in the spec `android-standalone-build`. A copy of the record in the test resources would avoid that, but could drift from the evidence. Without the input Gradle would call the tests up to date after a change of the record.

### D6. Component map

- `android` `ci-paths`: the folder `docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/locked/`.
- `web-extension` `ci-paths`: `android/system-tests/`, and below `android/app/src/` the folders `test/java/me/nagaev/veles/delivery/`, `test/java/me/nagaev/veles/sharing/`, `androidTest/java/me/nagaev/veles/connections/` and `androidTest/java/me/nagaev/veles/pairing/`.
- `tooling` `ci-paths`: `web-extension/test/device-matrix/coverage.json`, because a new test in `scripts/tests/test_components.py` reads it and fails when a file of the table does not select `web-extension`.

`ci-paths` are for checks only and never cut a release.

### D7. CI

`check-android.yml` uploads the results of both modules. The contract test pins both paths. Nothing else in the workflow changes.

## Risks / Trade-offs

- [The emulator of CI is slower than the probe] → bounds of 60 s per state; four tests took 12 s in the probe, so the job has room.
- [Android's screens or `dumpsys` texts change with another API level] → CI pins API 33; every read is in `Phone`, and a failure names the state.
- [A test leaves the emulator changed and disturbs the next] → each test starts with a force-stop, grants what it needs, and `@After` puts back the settings.
- [An earlier failure in `:app` hides the new tests in CI] → accepted; the job is red in any case.
- [Tests skip themselves silently on the emulator] → the change records that 4 tests ran and none was skipped in CI.
- [Five cases leave the runs of a single task] → they stay in the release set, and a change of the contract with real devices still runs them.

## Migration Plan

None. Reverting the commit removes the module and the tests.

## Open Questions

None.
