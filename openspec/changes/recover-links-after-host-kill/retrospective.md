# Retrospective

## Wins

- The phones' own trace showed the cause (a new hello in an old session) before any design; the run after the change shows the planned sequence: refusal at 13.2 s after the kill, one new connect per phone at 18.2 s, both connected by 20.6 s.
- A prototype that renewed after every failed authentication broke the replay of `ambiguous-address`, so only the phone's own rejection is renewed.

## Misses

- Comments and the protocol document that state the old rule were left as they were; the branch review found them.

## Plan deviations

- None in the code. One rehearsal failed before the kill and was repeated after its log was read.

## Skill/workflow compliance

- Tests first in each code task; one whole-branch review and one review of the run record.

## Surprises

- Windows can answer `unreachable` to the one connect of a device that a search just found; the case then waits for the user.

## Promote candidates

- None.
