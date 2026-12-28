## Why

Four recent runs with real devices took 33 hours of wall-clock time. About 11 hours of it was spent waiting for the owner's answers and about 11 hours in device and browser runs; the model's own work was about a tenth. Questions about the lock screen or allowed changes came minutes after the start and waited over an hour each. Runs of up to 32 minutes failed at their end because of a wrong step in a private script, and the cases themselves waited in fixed pauses although the awaited state was visible much earlier. The scripts still exist only on one machine, partly in a temporary folder.

## What Changes

**Owner input**
- From: each run finds out by itself what it needs from the owner, and asks when it gets there.
- To: a page holds a short checklist, the owner's standing answers and the place for the answers of one task. Planning reads them and asks only for what is missing, in one batch. An unanswered question still waits.
- Reason: a question asked during a run waits for hours.
- Impact: non-breaking; planning instructions, one row of the decision policy.

**Device drivers**
- From: private Python, shell and PowerShell scripts beside the device matrix tool, tied together by printed step names.
- To: steps of the device matrix tool, with documentation, tests of their logic and committed cases. What belongs to one home (serials, addresses, folders) is in a private configuration file outside the repository.
- Reason: each run wrote them again, with new faults.
- Impact: non-breaking; old case files still run.

**Rehearsal and device hold**
- A rehearsal goes through every step and selector of a case in 1 to 2 minutes, without the long waits. It is never evidence.
- A long run is refused without a passed rehearsal of the same case, tool, configuration and builds.
- A device is held by one run at a time.

**State-based waits**
- From: fixed pauses of 5 to 60 seconds.
- To: a wait for the observed state with a bounded timeout. A fixed wait stays only where the delay is what the case tests or where the window shows that something does not happen, and it states its reason.
- Reason: about 160 of the 211 to 241 seconds of a connection-closing case pass before the ending.
- Impact: non-breaking; no case, check or evidence requirement is removed.

**When real devices are needed** (added by the owner on 2026-12-28)
- From: every behaviour change needs a real device, an emulator or Chrome.
- To: every behaviour change needs automated tests; real devices only for the contract with them, and then only the affected cases.
- Reason: this change made 143 device runs of about 4.7 hours, most of them for behaviour that automated tests can show.
- Impact: narrows an evidence requirement that the issue wanted unchanged; the owner decided it. Moving the cases into automated tests and 5-minute device checks are follow-up issues.

## Capabilities

### New Capabilities
- `owner-device-input`: the owner-input checklist, the standing answers, where answers are recorded and how planning uses them.
- `device-case-runs`: the device matrix tool's cases with outside actions, state-based waits, rehearsal, device hold, private configuration and restore.

### Modified Capabilities
- `real-device-testing`: the rule also points to the owner-input page, so that planning meets it (a new requirement). By the owner's decision of 2026-12-28 it asks for a run on real devices only when a change touches the contract with them.
- `hooked-rule-delivery`: the always-on pointer states the new form of that rule.

## Impact

- `web-extension/test/device-matrix/`: the tool, its tests, committed cases and the scripts it runs on the computers; `web-extension/package.json` (test list).
- `docs/device-runs.md` (new), `docs/otp-20-gate-c-runbook.md`, `openspec/config.yaml`, `openspec/decision-policy.md`, `.agents/hooked-rules/repo-real-device-testing.md` with its line in the root `AGENTS.md`, `docs/releasing.md`, the documentation site's pages for the new capabilities.
- New evidence of the comparison runs in a new folder under `docs/evidence/`.
- No product code, no protocol, no dependency, and nothing under `.agents/harness/`.
- Outside this repository: the conductor could check for the owner's comment before it starts a task. That is named in the pull request and not done here.
