# Retrospective

## Wins

- The whole refactoring was written and measured during planning and kept as patches; each applied to the branch with
  the expected baseline removals (3, 9, 8, 7, 4, 6) and 181 of 181 tests.
- Old and new code were compared on altered and random input, about 1.1 million results (`brainstorm.md`). The
  whole-branch review ran its own comparison and found nothing (round 1 of 5).

## Misses

- The comparison found three faults in earlier versions of the split, each corrected before the plan was pushed.
- The first plan review found a step of `plan.md` that would have failed: the oracle creates no report folder.
- Scratch clones under `/tmp` filled the volume that other sessions share. The work moved to the home folder.

## Plan deviations

- `master` had one new commit, merged before the first patch. The patches applied unchanged.

## Skill and workflow compliance

- `executing-plans`, one whole-branch review, `openspec-verify-change`; no step skipped. No new failing test was
  written first, since behaviour does not change.

## Surprises

- The verify gate's `turn-end` level also runs the web-extension and native-bridge static checks for this diff, so
  their `node_modules` had to be installed.

## Promote candidates

- None.
