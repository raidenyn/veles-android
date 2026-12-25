# Retrospective

## Wins

- The whole-branch review found a real gap before the pull request: a lost acknowledgement that no repeated push
  reveals was never repaired. A failing test reproduced it, and the fix then ran on Windows and macOS.
- The device runs covered both directions of loss on two computers. The last leak scan read 52 codes and found none.

## Misses

- The design assumed that a repeated push always follows a lost record. A refresh, a phone lock or an expired event can
  come first. The plan's tests did not exercise that order.
- The macOS row with the computer's Bluetooth off was first recorded as not run. The owner had to ask for it to be done
  remotely.

## Plan deviations

- Tasks 6 and 7 are one commit: the new state does not type-check without its page text.
- Two fixes came from the device runs: design D13 (reconnect after a lost record) and its first delay of 5 seconds.
- The branch review added the reconnect on a silent phone, which narrows one `otp-protected-pull` scenario.

## Skill/workflow compliance

- Execution under `executing-plans`, one inline implementer; whole-branch review of 2 rounds on claude-opus-5-6.
- A debug instrumentation driver was used for pairing on the phone and deleted before the checks.

## Surprises

- A phone cannot end the Bluetooth link from its side, so a session end on the phone leaves Chrome "connected".
- The connector's request timeout equals the host's connect timeout, so a late host error stops the bridge.
- Turning a computer's Bluetooth off outlasts the three automatic reconnects, and on macOS the bridge then needs
  "Reconnect".

## Promote candidates

- For every loss or retry rule, test each event that can arrive before the repeat.
