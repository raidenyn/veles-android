# Evidence

Emulator: 37.3.10 with the API 33 `google_apis` x86_64 image, revision 17, in a container of its own.

## Deliberate breaks

Both were put back; `git diff -- android/app/src/main` then printed nothing.

| Break of product code | Test that failed | Message |
| --- | --- | --- |
| `SystemDeliveryClock` reads `uptimeMillis` in place of `elapsedRealtime` | `LockedPhoneTest`: "a code expires while the phone sleeps" | `expected:<e[mpty]> but was:<e[vent]>` |
| `SharingService.onStartCommand` ends with `START_NOT_STICKY` | `AppEndedTest.aCrashedAppSharesAgainInANewProcess` | `Not within 60000 ms: sharing runs in a new process` |

## A flaky setup, found and fixed

The first version of the setup tapped the sharing control until sharing ran. A second tap before the screen
changed turned sharing off again: 2 of about 10 runs failed with `delivery disabled`. The setup now taps
once and waits. 18 runs of the three tests of `AppEndedTest` in a row then passed.

## Full run

| Command | Result |
| --- | --- |
| `testDebugUnitTest lintDebug spotlessCheck detekt` | pass, 1196 unit tests, 0 failed, 0 skipped |
| `connectedDebugAndroidTest` | pass, `:app` 134 tests (the skipped ones need a physical phone), `:system-tests` 4 tests, 0 skipped |
| `:system-tests:connectedDebugAndroidTest`, three runs in a row | pass, 4 tests each, none skipped; `hide_error_dialogs` and the lock screen as before |
| `web-extension`: `npm test`, lint, typecheck, format check | pass, 2187 tests, 3 skipped |
| `python3 -m unittest discover -s scripts/tests` | pass, 473 tests, 38 skipped |
| `node --test verify/test/workflow-contracts.test.mjs` | pass, 64 tests |
| complexity check, `check_site.py`, `openspec validate --strict`, verify gate `turn-end` | pass |
| `sh verify/check-android-layout.sh` | checks 1 to 3 and 5 to 7 pass; check 4 fails on `:rust:installCargoNdk` run twice, as it does on the merge base 5615dd48. CI does not run this script. |

No run on real devices: no product code and no contract changed.
