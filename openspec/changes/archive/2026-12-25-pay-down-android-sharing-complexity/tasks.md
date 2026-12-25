## 1. Pin the behaviour

- [x] 1.1 Add four characterization tests to `SharingGattServerTest.kt`; they pass on the code before the split (evidence: SharingGattServerTest passes on the unsplit code at cf7f756)

## 2. Split

- [x] 2.1 Split the four callbacks of `SharingGattServer`; each function scores 15 or less, the sharing tests pass and the four baseline entries are gone (evidence: 305 sharing tests, detekt, spotlessCheck, check --full at bc97311)
- [x] 2.2 Split `GattTransport.receive` and `SessionHost.handleStep`; each function scores 15 or less, the sharing tests pass and the two baseline entries are gone (evidence: sharing tests, detekt, spotlessCheck, check --full at 3814be1)

## 3. Prove

- [x] 3.1 Run the full complexity check, the Android unit tests, the style checks and the release guard; all pass (evidence: check --full, testDebugUnitTest, detekt, spotlessCheck, lintDebug, assembleRelease, releaseHookGuard at 3814be1)
- [x] 3.2 Run the sharing flow on a real phone with Chrome on Windows and record the results for the pull request (evidence: NE2215, Android 15, Windows 10.0.26300, Chrome 159, code of 3814be1; all 8 scenarios passed, the Bluetooth off/on one only after connecting to the new advertised address of the phone; no crash or sharing exception in the log)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
