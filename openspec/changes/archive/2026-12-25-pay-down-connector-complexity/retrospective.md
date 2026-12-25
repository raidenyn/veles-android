# Retrospective

## Wins
- The planned patches applied unchanged; all fifteen baseline entries are gone.
- The branch review ran base and head side by side and found no behaviour difference.

## Misses
- The plan said existing tests covered a link that ends mid-step; none failed without the guards. Of the three new tests,
  one fails when the loop guard and the send guards are both gone, and two pin the erasure of owed records.

## Plan deviations
- OnePlus 6T instead of the NE2215; the branch review ran before the device run.

## Skill / workflow compliance
- Followed: executing-plans, the review loop, verify, the device run.

## Surprises
- The home PC and phones are shared between parallel tasks: the native-host registry entry is one per user.
- The device plan names page texts that nothing renders.

## Promote candidates
- Break a guard on purpose before a plan calls it tested.
