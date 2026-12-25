# Retrospective

## Wins

- Old and new code were compared on random input during planning, about 668,000 results with no difference
  (`brainstorm.md`); the whole-branch review found no issue (round 1 of 5).
- The split was saved as patches, and each applied with the expected suite results and baseline removals (19, 9, 8, 4).
- The comparator gave identical reports for two signed pairs from the MacBook (`device-run.md`).

## Misses

- A first split of `check_stage_inputs` changed the order of two refusals. It was found and fixed before the plan was
  pushed.

## Plan deviations

- The signed files came back from the MacBook as text, because `homepc` has no way to copy a file back, and each was
  checked against its SHA-256.

## Skill and workflow compliance

- `executing-plans`, one whole-branch review, `openspec-verify-change`; no step skipped.

## Surprises

- The committed Mach-O fixture already carries a signature.
- The MacBook has no Python 3.12 or later, so the suites did not run on macOS.

## Promote candidates

- None.
