# Retrospective

## Wins
- The patches measured at planning applied unchanged: each task passed format, lint, tests, the Windows clippy run and the
  full complexity check at once.
- The base-commit host on the same PC settled three odd results of the device run as not caused by the change.

## Misses
- The plan named the NE2215 although adb cannot grant sensitive-notification access there.
- The first cleanup removed the run folder while a host still held a file in it.
- The console listener of the first device pass did not survive page reloads, so a second pass was needed.

## Plan deviations
- OnePlus 6T in place of the NE2215; the whole-branch review ran before the device run.

## Skill and workflow compliance
- Reviewer by the owner's instruction (claude-opus-5-6); one round, clean.

## Surprises
- A phone comes back with a new Bluetooth address after its Bluetooth restarts, so the saved address stops answering.
- One Gradle daemon disappeared during a run; the rerun passed.

## Promote candidates
- Device runs of the connector: start from the OnePlus 6T, and attach the console listener for the whole run.
