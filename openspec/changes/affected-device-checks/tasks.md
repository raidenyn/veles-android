## 1. Shorter lifetime in debug builds

- [x] 1.1 `OtpEventBuffer` keeps a lifetime per event, limited to 600 s, and finds the next expiry over all events; unit tests show the mixed lifetimes (evidence: OtpEventBufferTest at f3a70178)
- [x] 1.2 The debug source set has the short lifetime in memory and the receiver's command for it, the release source set has the constant; unit tests cover the accepted and refused values and the release file, and the forbidden strings of the release check name the switch (evidence: DeliveryCommandsTest, ReleaseGuardStringsTest and releaseHookGuard at f6ecd541)

## 2. The tool in smaller modules

- [x] 2.1 The rarely used steps are in modules under `steps/` that are loaded when a step needs them, with the behaviour and tests unchanged (evidence: device-matrix unit tests and a case without devices before and after, at 471f26ae)
- [x] 2.2 The phone actions are in modules under `phone-actions/`, with the behaviour and tests unchanged (evidence: device-matrix unit tests and a case without devices before and after, at 471f26ae)

## 3. Rehearsals that depend on what a case uses

- [x] 3.1 `uses.ts` names the files that a case uses, and the identity of a rehearsal holds only these and the used settings; unit tests edit a used and an unused file (evidence: uses.test.ts at 5f589b58)
- [x] 3.2 A rehearsal that used a file which `uses.ts` did not name is not kept, and the tool names the file (evidence: uses.test.ts at 5f589b58)

## 4. Several cases in one session

- [x] 4.1 `fresh` is a field of a case, `session-plan.ts` says which cases can take over and hand on a page, and every committed case has `fresh` exactly when it needs it (evidence: session-plan.test.ts at 0063667a)
- [x] 4.2 A `Run` can hand its page and the log of its open port to the next `Run`; unit tests show the numbers of the ports, the judge's result and that an old message answers no wait (evidence: handover.test.ts and tap-reports.test.ts at 8856585a)
- [x] 4.3 `run.ts` takes a list of cases and runs them as a session with one record and verdict each, the shared ending, the restore after a failure and `session.json`; a call with one case behaves as before (evidence: session.test.ts, case-list.test.ts and two cases without devices at a27422fd)

## 5. New cases

- [x] 5.1 `smoke` and `pair-again` exist, with rows in `coverage.json`, and `smoke` needs no rehearsal (evidence: session-plan.test.ts and coverage.test.ts at 960e7dae)
- [x] 5.2 The phone action `lifetime` with its opposite, and the cases `expired-code-short` and `locked-default-policy-short`, with rows in `coverage.json` (evidence: phone.test.ts and coverage.test.ts at 960e7dae)
- [x] 5.3 `gate_c_timing.py` can judge the short run and marks it as one; without options it refuses the record of a short run (evidence: test_gate_c_timing.py at 960e7dae)

## 6. The command for the affected cases

- [x] 6.1 `areas.json` and `affected.ts` give the cases of a list of changed files; unit tests check the table, each contract area, and new files under each root (evidence: affected.test.ts at 14bd5b27)
- [x] 6.2 `npm run device-affected -- <base>` prints the affected, covered and failing cases, the notes, the expected times and the command to run (evidence: affected-cli.test.ts and the four past commits at 5859f91d)

## 7. Rule and documentation

- [x] 7.1 The rule for real devices, `docs/device-runs.md`, `docs/releasing.md`, the tool's `README.md` and the documentation site describe the command, the session, the rehearsal and the short cases (evidence: check_site.py and check_offline.py at 4f26aeb6)
- [x] 7.2 All checks of the verify gate pass, and deliberate breaks show that the release check, the session's verdict and the used files are noticed (evidence: verify gate turn-end and the breaks of tasks 2, 8 and 13 at 4f26aeb6)

## 8. Real devices (Windows PC and both phones)

- [x] 8.1 The new debug app is on both phones, with the same signing certificate and the data kept (evidence: docs/evidence/device-runs/affected-cases.md at 846ef7cd)
- [x] 8.2 At least three cases have the same verdict alone and in one session, and a session goes on after a case that fails on purpose (evidence: docs/evidence/device-runs/affected-cases.md at 846ef7cd)
- [x] 8.3 `smoke` and the affected cases of one real earlier change ran in 5 minutes or less, from the start of the command to its end (evidence: docs/evidence/device-runs/affected-cases.md at 846ef7cd)
- [x] 8.4 Both short cases and `pair-again` ran, and an edit between a rehearsal and a run was accepted or refused as specified (evidence: docs/evidence/device-runs/affected-cases.md at 846ef7cd)
- [x] 8.5 The records are in `docs/evidence/device-runs/` without private data, `case-seconds.json` has the measured times, and the devices are as they were before (evidence: docs/evidence/device-runs/affected-cases.md at 846ef7cd)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
