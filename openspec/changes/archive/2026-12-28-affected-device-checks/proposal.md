## Why

A change that touches the contract with real devices must be checked on them, and the rule asks for 5 minutes or less. Today nothing says which cases a change affects, every case connects both phones again, an edit of any file of the tool ends every rehearsal, and two cases take 32 minutes because a code lives for 10. So a check takes far longer than 5 minutes, or it is chosen by guess. The owner decided on 2026-12-28 to do all of the proposed steps against this.

## What Changes

- A command takes a base commit and prints the affected device cases, those that automated tests cover instead, the expected time and the command that runs the rest. A committed table maps source paths to cases.
- A new `smoke` case: connect, receive a code, lose the connection, recover.
- **Several cases in one session**
  - From: one case per call, each with a new connection of both phones.
  - To: a list of cases per call. The page and its links go to the next case, a case that needs a fresh start says why, and a failed case is put back first. One case per call works as before.
  - Reason: connecting takes a large part of the time.
  - Impact: non-breaking.
- **What ends a rehearsal**
  - From: any change of the tool's folder or the whole configuration.
  - To: a change of the case, of the steps, scripts and settings that it uses, or of the installed builds.
  - Reason: an edit of the documentation or of another case's step ended every rehearsal.
  - Impact: non-breaking. The rehearsals kept so far count no more, once.
- **Lifetime of a code in debug builds**
  - From: always at most 600 s.
  - To: the same, and a debug build can be told to use a shorter one until its process ends. A release build has no such switch, and a check of the release package proves it.
  - Reason: two cases wait for the expiry.
  - Impact: none on release builds.
- A case `pair-again`: a removed phone pairs again over the radio and delivers. The existing `pair-phones` needs phones without a pairing, so it cannot run for one change.
- Short variants of `expired-code` and `locked-default-policy`. The long cases stay unchanged in the full set before a release.
- The rule and the page about real devices say that a case with full automated tests is not chosen for a single change, and that the smoke case always runs with the affected ones.

## Capabilities

### New Capabilities
- `affected-device-cases`: which device cases a change affects, how the command finds them, what it prints, and the smoke case.

### Modified Capabilities
- `device-case-runs`: several cases in one session, what a rehearsal depends on, and cases with a shorter expiry.
- `otp-delivery-buffer`: a debug build can shorten the lifetime of a new event, a release build cannot.
- `real-device-testing`: a run for one change covers the smoke case and the affected cases without full automated tests.

## Impact

- `web-extension/test/device-matrix/`: new command, table, session, smaller step modules, four new cases, tests, `README.md`; `web-extension/package.json` scripts.
- `android/app`: `delivery/OtpEventBuffer.kt`, one small file in each of the debug and release source sets, the debug receiver and its manifest, the forbidden strings of the release check.
- `docs/checks/gate_c_timing.py`: optional values for a short run; the defaults stay.
- `docs/device-runs.md`, `.agents/hooked-rules/repo-real-device-testing.md`, `docs/releasing.md` and the documentation site's list of specs.
- No new dependency, no change of the message format, and no change of a release build's behaviour.
