# Retrospective

## Wins
- The planned patches applied unchanged; all twenty extension entries left the baseline.
- The whole-branch review ran the new tests against the old source and found no behaviour difference.

## Misses
- Two guards of the split have no test of their own: the key erasure after a failed confirm seal and the deadline check inside `#upgradeMirror`.

## Plan deviations
- OnePlus 6T only; the branch review ran before the device run.

## Skill / workflow compliance
- Followed: executing-plans, the review loop, verify, the device run.

## Surprises
- The phone screen tools failed until the automation server that an earlier call had started was stopped.
- `revocation-integration.test.ts` can fail at random on a signature byte, on the base commit too.

## Promote candidates
- None.
