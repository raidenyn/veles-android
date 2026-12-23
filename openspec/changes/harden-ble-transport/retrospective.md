# Retrospective

## Wins
- The two-phone runs found a real defect the unit tests and `master` had missed: the advertisement outlived Bluetooth off (`docs/evidence/otp06-hardening/advertisement-diagnostics/`).
- The whole-branch review found that a Stop during turning off still left it running (942dc380).

## Misses
- A commit hook rejected a command that also held the spec and design edits; only the commit was retried, and the next review caught the missing records.
- `adjudication.md` was committed holding a fragment of the extraction script; the content was not read before the commit.
- Bluetooth dump excerpts took in bonded device names; they were cut before the first commit.

## Plan deviations
- Design D8 and task 3.3 were added during apply.
- The whole-branch review ran before the final phone runs.

## Skill/workflow compliance
- Red-first tests for each behaviour fix. The first D8 fix was tried on a phone and failed there before the second.

## Surprises
- `getBluetoothLeAdvertiser()` returns nothing while the adapter turns off, and the stack drops a stop sent then.
- The central's link outlives the app's Stop while the radio stays on (#208).
- The shared peripheral phone was rebooted by someone else between the two run sets.

## Promote candidates
- Read a generated evidence file before committing it.
