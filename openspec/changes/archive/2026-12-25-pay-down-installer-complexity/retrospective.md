# Retrospective

## Wins

- The complexity baseline lost its 34 installer lines and no line was raised. The whole-branch review found no behaviour difference beyond the two the design accepts.
- The device run used an unpacked test extension and the DevTools command `Extensions.loadUnpacked`, so Chrome started the installed host on both machines without a signed build.

## Misses

- The first macOS attempts failed on the state of the machine, and the reason took three attempts to find: the report says only `inspection-denied`.
- The device scenario for self-uninstall accepts two results, so it could not tell whether the Windows cleanup helper worked. A second build of the base commit was needed to compare.

## Plan deviations

- `homepc session end` was left out, since other work ran on the machines.
- The base-commit comparison was also made on Windows, where no result differed from the plan.

## Skill and workflow compliance

- No failing test came first: the change keeps behaviour, and the existing tests are the guard.

## Surprises

- On macOS a dead child process, or a program whose binary an update removed, blocks `install` with `inspection-denied`, also in the base commit.
- On Windows the installed engine of a debug build ends its own uninstall with `cleanup-pending`, also in the base commit.

## Promote candidates

- None.
