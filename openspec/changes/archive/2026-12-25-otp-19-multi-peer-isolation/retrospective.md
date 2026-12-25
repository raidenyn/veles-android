# Retrospective

## Wins
- The physical runs found a defect the unit tests and two review rounds missed: a Windows `access_denied` of one link
  disabled every phone's controls (fixed in `88e8cca`).
- An adjudicator that ran no case found it, and found expectations the evaluator passed but the runs did not meet.

## Misses
- The two-profile document first described that defect as Windows behaviour, from a script that skipped disabled buttons.
- A cleanup script imported without arguments removed the test pairings of one phone in the middle of a run.

## Plan deviations
- Background copy on macOS and Bluetooth off on the Mac were not observed; the ninth client used occupied slots.

## Skill and workflow compliance
- A code change after the whole-branch review got a third review round before the receipt.

## Surprises
- Windows keeps a lost link for about 180 s, and its page needs a click after Bluetooth returns (#241).

## Promote candidates
- A driver script should report a disabled button as disabled, not as missing.
