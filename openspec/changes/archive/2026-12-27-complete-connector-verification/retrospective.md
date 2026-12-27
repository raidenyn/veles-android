# Retrospective

## Wins
- Device runs found five product defects that the unit tests did not: see the pull request.
- An adjudicator that ran no case found claims that the logs did not support (kill during a recovery, late codes,
  closing times); three rows were run again instead of worded around.

## Misses
- The first closing times mixed the phone, tool and computer clocks (`timings.txt`, corrected after adjudication).
- Several `PASS` lines were written from the intent of a case, not from its log.
- The first phone-code generator sent the same code again, so a late-events run proved nothing about new codes.

## Plan deviations
- The macOS permission case was not run: the switch needs the owner's Touch ID or password.
- Device runs moved through five commits of the product code, as each defect was fixed.

## Skill / workflow compliance
- The whole-branch review used all five rounds; the fourth and fifth covered the fixes of the device runs.

## Surprises
- macOS refuses a phone as already connected after Bluetooth off and on (#257).
- `adb shell cmd notification post` is picked up as a bank message and gives a new code each time.

## Promote candidates
- Check each evidence claim against its log before writing the result.
