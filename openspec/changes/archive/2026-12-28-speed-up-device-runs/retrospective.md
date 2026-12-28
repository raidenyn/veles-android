# Retrospective

## Wins

- The converted case takes about half the time of the earlier driver (127 and 126 s against 265 and 258 s) with the same verdict.
- Rehearsals found faults in minutes: 42 of the first runs failed there and not at the end of a long run.
- A separate agent that ran no case compared the records with the raw logs. It found three rehearsals on macOS that had passed wrongly, and several claims that were stronger than the logs.

## Misses

- The plan ran every case on both computers. The issue did not ask for that, and it made about 143 runs of 4.7 hours. The owner stopped it and narrowed the rule for device runs.
- A wait for a message accepted one that was there before the step. Only the branch review found it, after most device runs were done.
- The owner was asked for a permission on the Mac although the real cause was a reserved word in the agent's own script.
- Two tasks used the same phones for ten minutes after a late message, so those runs could not be used.

## Plan deviations

- The device check after the review ran on Windows only, by the owner's decision.
- The device rule was rewritten in this change, by the owner's decision. The plan had only a pointer to the owner-input page.
- `close-host-killed` did not run in full on Windows, because its rehearsal fails.

## Skill/workflow compliance

- The branch review used its five rounds. The last ended without a critical or high finding in the branch.
- Verify passed with warnings, which `verify.md` lists.

## Surprises

- Android removes an app's notifications when the app is stopped by force. A simulated test written from belief would have said the opposite.
- Windows needed almost a minute to find a phone in one run.

## Promote candidates

- Let an agent that ran nothing check device records against the raw logs before they are called evidence.
- Review a test tool before its long device runs, not after them.
