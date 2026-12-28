## Why

`locked-default-policy`, `force-stop`, `process-ended` and `permission-revoked` need a real phone and a computer today, and one of them runs for over half an hour. What they check on the phone is our own logic and documented Android behaviour, both of which can run in CI. The table of covered cases still says "covered by the Android task" for them. This change is that task.

## What Changes

- New Robolectric tests run the app's own delivery path on a simulated phone: the replay of the recorded locked-phone run, the expiry while the phone sleeps, a code that waits for a computer, and the sharing service after a restart by Android.
- A new test-only Gradle module, `android/system-tests`, checks on the emulator what Android does to the app: force-stop, ended process, revoked permission, lock screen. The present CI command runs it.
- `coverage.json` names the tests for every Android check. The mark `android` leaves the format.
- `force-stop`, `process-ended`, `permission-revoked`, `locked-default-policy` and `pull` are listed as automated in `docs/device-runs.md` and move to the release set. No case is deleted.
- The component map runs the check of the table when an Android test changes, and the Android tests when the replayed record changes.
- No product code changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `device-case-coverage`: the mark for Android is gone, so every check needs a test or a device reason; what Android does is checked on an emulator, from outside the app; deliberate breaks are recorded for the two Android kinds of tests too.
- `android-standalone-build`: the Android build has a test-only module and may read one recorded run outside `android/` as a test input.

## Impact

- `android/system-tests/` (new), `android/settings.gradle.kts`, `android/build.gradle.kts`, `android/gradle/libs.versions.toml`, `android/app/build.gradle.kts` (one more test input), `android/app/src/test/`.
- `web-extension/test/device-matrix/`: `coverage.json`, `coverage.ts`, `coverage.test.ts`, `README.md`.
- `.github/components.json`, `.github/workflows/check-android.yml` (uploaded results), `verify/test/workflow-contracts.test.mjs`, `scripts/tests/test_components.py`.
- `docs/device-runs.md`, `docs/android.md`, `docs/ci.md`, `android/AGENTS.md`.
- `android / instrumented-tests` takes about a minute longer. No new dependency.
