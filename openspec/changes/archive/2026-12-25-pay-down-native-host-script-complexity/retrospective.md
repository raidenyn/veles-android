# Retrospective

## Wins

- Old and new code were compared on random input during planning, so that the split was proved before it was applied
  (`brainstorm.md`); the whole-branch review found no difference and no issue (round 1 of 5).
- The split was saved as patches, and each applied with the expected suite results and baseline counts (11, 10, 5, 7).

## Misses

- A first split of `execute_case` changed behaviour. The random comparison found it before the plan was pushed.

## Plan deviations

- None.

## Skill and workflow compliance

- `executing-plans`, one whole-branch review, `openspec-verify-change`; no step skipped.

## Surprises

- Two tests of `test_evidence.py` fail on the base commit, because the evaluator refuses the tracked symlink
  `.claude/rules`. No physical acceptance run can compute its source anchor until that is fixed.
- On this machine `gitleaks` is not installed, so the pre-commit secret scan did not run.

## Promote candidates

- None.
