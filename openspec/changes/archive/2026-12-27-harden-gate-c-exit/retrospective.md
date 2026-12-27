# Retrospective

## Wins
- The whole-branch review found two real defects after the device runs, and the re-review found two more in their first
  fix. All four have tests that failed first.
- A separate adjudicator caught claims that said more than the evidence showed, and one missing record.

## Misses
- The code review ran after the frozen device runs, so its fixes left the runs on an older build. Review before the freeze.
- The first fix for the erasure limit did not check the two endings that rely on state the erasure clears: a cancel and a
  removal that is still being answered.
- One evidence note said "every pairing code" for a list that lacked about a dozen.
- One rerun row had no stored record the first time.

## Plan deviations
- The five spec pages are written at archive time, because they import files that archive creates.
- Gate C is accepted on the old build by the owner's decision, not rerun as design D13 says.

## Skill/workflow compliance
- Executor `executing-plans`; three whole-branch review rounds of a cap of 5.

## Surprises
- An entry under "Ongoing advertising" stayed in the Bluetooth dump while nothing was on the air.

## Promote candidates
- In a plan with frozen-build evidence, put the whole-branch review before the freeze.
