# Retrospective

## Wins

- The release build check found that R8 renamed the settings fields, which already broke auto-copy in
  release builds. Fixed by one keep rule and confirmed on a phone.
- Virtual time and an injected clock covered expiry and the purge loop without a wait; the ten-minute case
  on the phone matched (`purged retained=0`).
- One whole-branch review round, no critical or high finding.

## Misses

- Comparing signing certificates by pulling the installed APK over the slow adb link ran into the 30-minute
  background limit. Reading only the tail of the APK (the signing block) takes seconds, and `adb push` is
  compressed where `adb install` is not.
- The line-length rule of detekt and the format rule of spotless disagreed on one test helper; only the
  verify gate's turn-end level runs spotless.

## Plan deviations

- The plan expected the app-op to be set on both phones; the NE2215 refuses it. Shell-posted notifications
  were readable anyway.

## Skill/workflow compliance

- TDD followed per task; each test file failed before its implementation.

## Surprises

- ColorOS keeps a swipe lock screen with no credential, which still counts as locked for the policy.

## Promote candidates

- Check an installed build's signer from the APK tail instead of a full pull.
