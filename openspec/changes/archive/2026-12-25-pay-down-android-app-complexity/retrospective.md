# Retrospective

## Wins

- The 13 functions were split in a scratch clone while planning, so the implementation applied
  measured patches. The baseline lost exactly those 13 entries (154 to 141).
- The whole-branch review found no behaviour change: 0 critical, 0 high, 0 low.

## Misses

- The plan assumed the emulator could run the screen tests. Its Android 17 image with 16 KB pages
  cannot run espresso or MockK, on the merge base either. The tests ran on the NE2215.
- The plan did not say that a scratch clone and the worktree give different version codes
  (a worktree build has code 1), which made the first install of the new build fail as a downgrade.

## Plan deviations

- Screen tests on a phone instead of the emulator. The owner chose to remove the emulator's old
  debug app first.
- Sharing runs used Chrome for Testing: branded Chrome no longer loads an unpacked extension by flag.

## Skill and workflow compliance

- `executing-plans` with one whole-branch review; verify and finalize by the schema.

## Surprises

- The phones, the emulator, the native-host registry key and `/tmp` are shared with parallel task
  runs, which had to be coordinated by message.
- One radio run failed with GATT status 4 on a second CCCD write and passed on the next run.

## Promote candidates

- Device plans should say which emulator image can run the instrumented tests.
