# Retrospective

## Wins

- The probes on two phones before the design showed that a hold on every link would cut other apps' centrals.
- The whole-branch review found two write paths that the design covered and the code did not: an oversized write and a write
  ahead of the refusal. Both have tests that failed first.

## Misses

- The first proof run of `RecheckEffectTest` against three breaks passed each time, because the app APK had not installed.
- The write ahead of the refusal was deferred as minor, though it broke a requirement.

## Plan deviations

- The test of the queued re-check needed `runOneTask` to order the looper work.
- `adb install -r -d`, because the phones held a probe with a higher version code.

## Skill and workflow compliance

- Tasks ran with `executing-plans` and TDD. Three apply review rounds, the last two clean.

## Surprises

- `/tmp` was nearly full, so Robolectric's SQLite tests failed until the test JVM got another temporary folder.
- On Windows the reconnect after a sharing restart needed the pick from the list (#241).

## Promote candidates

- None.
