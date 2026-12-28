# Retrospective

## Wins

- The device runs showed a fault that no rehearsal with the fake host had: codes of earlier runs pushed out the short
  code. `case.test.ts` now holds it.
- The whole-branch review found three high faults in the records of a session before the pull request.

## Misses

- The first verification failed: two requirements had no test (a case file that cannot be read, a browser that is
  gone). The plan's tests covered other problems of a case list, not these.
- The device runs were made before the review, so the fixes did not run on devices.

## Plan deviations

- The short expiry cases got a restart of the apps and the browser.
- The documentation page of the new capability moved to after the archive.

## Skill/workflow compliance

- Inline execution with one whole-branch review, then verify twice.

## Surprises

- The connector page keeps five codes and drops the one that expires first.

## Promote candidates

- Run the device cases after the whole-branch review, not before it.
