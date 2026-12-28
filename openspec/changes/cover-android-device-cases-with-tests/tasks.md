## 1. Simulated phone

- [x] 1.1 `LockedPhoneTest` replays `locked/run.json` through the app's dependency graph and gets the recorded answers, shows the expiry over a deep sleep and the first pull of a waiting code; the record is a declared input of the unit tests (D5) (evidence: `LockedPhoneTest` 3/3 and `SharingServiceTest` 34/34, spotless and detekt at 272a8ba3)
- [x] 1.2 `SharingServiceTest` shows that a service started again has a new session host, and that one started again without the permission does not share (evidence: `LockedPhoneTest` 3/3 and `SharingServiceTest` 34/34, spotless and detekt at 272a8ba3)

## 2. Emulator

- [x] 2.1 The module `android/system-tests` builds, is checked by detekt and Spotless, is not part of a release build, and runs after `:app` with `./gradlew connectedDebugAndroidTest`; `Phone` reads and changes the state of the emulator (D2) (evidence: `:system-tests:connectedDebugAndroidTest` 3 tests 18 runs in a row, dry runs, spotless and detekt at e31aae3f)
- [x] 2.2 `AppEndedTest` passes for force-stop, crash and revoked permission as in D3 (evidence: `:system-tests:connectedDebugAndroidTest` 3 tests 18 runs in a row, dry runs, spotless and detekt at e31aae3f)
- [x] 2.3 `LockedScreenTest` passes as in D3; all four tests pass three times in a row and leave the settings as they were (evidence: 4 tests, 3 runs, none skipped, settings unchanged, at fb83ecb0)
- [x] 2.4 CI uploads the results of both modules, and the contract test pins both paths (evidence: `workflow-contracts.test.mjs` 64/64 at fb83ecb0)

## 3. Table

- [x] 3.1 The field `android` is gone from the format; a row that has it fails the check; every row of D4 is filled, and the check passes on the repository (evidence: `coverage.test.ts` 16/16 at 5d2c6de3)
- [x] 3.2 The component map has the paths of D6, and a test fails when a file of the table does not select `web-extension` (evidence: `test_components.py` 91/91 and `components.py check` at 5d2c6de3)
- [x] 3.3 `docs/device-runs.md` lists the five new automated cases; `docs/android.md`, `docs/ci.md`, `android/AGENTS.md` and the README of the device tool describe the new tests and the format (evidence: `check_site.py`, agent-file check and verify gate turn-end at e3a3bb9a)

## 4. Proof and close

- [x] 4.1 A deliberate break of product code makes a Robolectric test fail and another one an emulator test; both are put back, and `evidence.md` has the break, the test and its message (evidence: `evidence.md`, both breaks, at 9d54cf2f)
- [x] 4.2 All unit and emulator tests, the extension's tests, the tooling tests, lint, format, complexity, `check_site.py` and the verify gate pass; `evidence.md` has the counts (evidence: `evidence.md` full run at 9d54cf2f)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
