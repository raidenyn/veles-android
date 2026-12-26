# Retrospective

## Wins

- The device runs passed every row at the first try, on Windows with two phones and on macOS with one.
- The whole-branch review found no critical or high fault in the code.
- A review of the evidence commit found two gaps that the result tables had missed.

## Misses

- The plan did not foresee that Android changes a connected phone's advertising address, so the list rule cannot hold in every case.
- The plan's app-restart step did not name the "Start again" tap that the app needs.
- The browser check's first version took the pairing panel's last render as a new panel; a real Chrome run found it.

## Plan deviations

- The debug app was not reinstalled on the phones: a build of the tested commit has the same entries and signer as the installed one.
- The app restart was not repeated with a foreign phone nearby.

## Skill/workflow compliance

- Executed directly (executing-plans), with one reviewer for the branch and one for the evidence commit.
- gitleaks is not installed in this container, so the pre-commit secret scan was skipped.

## Surprises

- The Windows PC reserves port ranges, so the first DevTools port did not open.
- `codesign` over SSH fails on the Mac; the bundle is signed from the logged-in session.

## Promote candidates

- A runbook for the two-phone device runs (extension id per folder, host origin allowlist, DevTools port) would save the set-up work of each task.
