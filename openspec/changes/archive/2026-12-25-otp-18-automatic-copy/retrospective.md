# Retrospective

## Wins

- The plan was carried out with no ruling against it; the first whole-branch review had no critical or high finding.
- A worker-side setting check was proved by mutation: without it the browser proof fails its "off" assertion.
- Device runs on Windows and macOS with real phones matched the plan's scenario tables.

## Misses

- The first round's four low findings (`automatic-copy.ts`, `page-view.ts`, `connector.ts`, a missing second-tab test)
  were not caught by the plan's tests; tasks.md 2.3 claimed a test that did not exist.
- The review fixes came after the device runs, so a second, shorter device run was needed for the checked tree.

## Plan deviations

- None in the code. The repeat device run used macOS only.

## Skill and workflow compliance

- Test first for the three code fixes (three failing tests, then green). The review ran before the device result was
  final, which cost the repeat run; reviewing before the device runs would avoid it.

## Surprises

- On a Mac with a locked screen Chrome reported a background tab as `visible`.
- A phone's Bluetooth address can change across a Chrome restart, so it has to be chosen from the list again.

## Promote candidates

- Order the whole-branch review before the device runs in plans that have both.
