# Retrospective: otp-17-chrome-connector-ux

## Wins
- The device runs found what 1200+ unit tests did not: a hung connect after pairing, a false "could not be verified"
  after a reload, saved addresses lost with the computer's Bluetooth off, and a failed first connect of a new macOS host.
- The separate reviewer's rounds found real defects in the fixes themselves (a late `send_failed`, a Connect that
  skipped the wait).

## Misses
- The design assumed that a host answers `busy` while an old link is up, and that a radio that is off is named by the
  connect. Neither holds on Windows.
- A fix from a review (round 3) was wrong on macOS and was only seen because the device check ran again after it.
- Review needed all five rounds.

## Plan deviations
- Master gained OTP-15 (pushed codes) during apply and was merged into the branch.
- The VoiceOver pass did not run (owner's choice).

## Skill/workflow compliance
- Inline executor with test-first fixes; reviews by separate agents; ledger kept.

## Surprises
- Android keeps a BLE link open in its BLE-only mode, so a phone with Bluetooth "off" still shows as connected.

## Promote candidates
- Re-run the device check after any review fix that changes connection timing.
