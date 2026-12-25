## 1. Split

- [x] 1.1 Split the four screen functions; each scores 15 or less, the unit tests and style checks pass and their baseline entries are gone (evidence: unit tests, detekt, spotlessCheck, androidTest compile and check --full at b3bf952)
- [x] 1.2 Split the handler reloader, the companion service and the two session engine functions; each scores 15 or less, the unit tests and style checks pass and their baseline entries are gone (evidence: unit tests, detekt, spotlessCheck, androidTest compile and check --full at 6692b38)
- [x] 1.3 Split the two functions of the conformance runner; each scores 15 or less, all scenarios pass with unchanged assertions and their baseline entries are gone (evidence: unit tests, detekt, spotlessCheck, androidTest compile and check --full at 23edcec)
- [x] 1.4 Split the three device test functions; each scores 15 or less, the device tests compile and their baseline entries are gone (evidence: unit tests, detekt, spotlessCheck, androidTest compile and check --full at cd03568)

## 2. Prove

- [x] 2.1 Run the full complexity check, the Android unit tests, the style checks and the release guard; all pass (evidence: check --full, testDebugUnitTest (1099, 0 failed), detekt, spotlessCheck, lintDebug, assembleRelease, releaseHookGuard at 21ab04e)
- [x] 2.2 Run the affected instrumented tests on the emulator, the pairing vectors included; all pass (pairing vectors on the emulator, screen tests on the NE2215: `device-run.md`)
- [x] 2.3 Run the screens, the code recognition and the sharing flow on a real phone with Chrome on Windows, and the two opt-in radio tests, and record the results for the pull request (`device-run.md`)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
