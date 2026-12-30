## Why

`AppEndedTest.aCrashedAppSharesAgainInANewProcess` fails now and then in the CI job `android / instrumented-tests`. That makes the required check `ci-ok` fail for changes that have nothing to do with it. There are two causes. Android 13 can drop the restart of the crashed app's service, and the setup can tap the share switch while it is on, which turns sharing off. The logs that CI keeps show neither.

## What Changes

- **State of Android during the tests**
  - From: the memory level and the idle state of the app are what they happen to be.
  - To: the memory level is fixed to normal in all tests of `:system-tests`, and the crash test exempts the app from the idle limits for a limited time. Both are put back.
  - Reason: these two states decide whether and when Android starts the service again.
  - Impact: tests only.
- **Turning sharing on in the setup**
  - From: the switch is tapped when "Turn on sharing first" shows, which is also the case when the switch is on.
  - To: the switch is tapped only while it is off.
  - Reason: a tap on a switch that is on turns sharing off.
  - Impact: tests only.
- **Failure message**: a wait that fails also prints the last things Android did with the app's processes and services.

No product code, workflow or dependency changes. That Android 13 can leave sharing off after a crash is a finding for a follow-up issue.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `device-case-coverage`: the emulator tests fix the states of Android on which a restart depends, change a switch only from its known state, and say on failure what Android did with the app.

## Impact

- `android/system-tests/src/main/java/me/nagaev/veles/system/`: `Phone.kt`, `SharingPhoneTest.kt`, `AppEndedTest.kt`, and the new files `Screen.kt` and `RestartConditions.kt`.
- `docs/android.md`: the paragraph about the emulator tests.
- `openspec/specs/device-case-coverage/spec.md`, at archive.
