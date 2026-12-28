## Design Summary

Conductor runs that need real devices spent about a third of their time waiting for the owner and a third in device and browser runs. This change shortens both without dropping, shortening or weakening a check:

1. A page with a short **owner-input checklist** and the owner's standing answers. Planning reads it and the owner's comment on the issue, and asks only for what is missing, in one batch.
2. The **device drivers** of the last two large runs become part of the existing device matrix tool in `web-extension/test/device-matrix/`, with tests of their logic. The tool gets a **rehearsal mode**, demands a passed rehearsal before a long run, and holds each device for one run at a time.
3. The device cases wait for the **observed state** with a bounded timeout. Each fixed delay that stays says why.

## Outcome

Outcome: ready
Authority: issue #263, which the conductor's start instruction names as the design approval, and the owner's answers of 2026-12-27 below for the device changes, the standing answers, the place of the answers and the Mac.

Assumptions:
- Most of a closing case is fixed pauses before the ending — step times read from the logs of the earlier runs: `closeport-1` 215 s, `closeport-2` 211 s, `killhost-1` 211 s, `shutdown-1` 241 s, `closetab-1` 240 s; about 160 s of each is `connected` 30, `share_cycle` 32 to 35, `reconnected` 45, `send_a` 29 and `send_b` 23.
- Every state that a pause stood for can be observed — a connected phone's row in `#phone-list` has the state text `Connected`, as the old regression script counted it (the Disconnect button alone also shows for a link without a full session, `phones.ts`), a received code is an incoming `message` on that phone's connection, a pending connect is a posted `connect`; all are in the tool's log or page already.
- The two platforms need no separate case files — the Windows and macOS copies in `docs/evidence/otp07-follow-up/cases/` differ in the `shape` of a made-up address, and some cases exist for Windows only.
- A device can be held without a stale lock — probe on 2026-12-27: a Node process that listens on an abstract Unix socket blocks a second one with `EADDRINUSE`, and after `SIGKILL` of the first the name is free at once.
- The author of a comment on the issue tells the owner from the agent — `gh repo view --json owner` names the owner's login; the agent's account is another login with `write` permission, the owner has `admin`.
- The devices are reachable — on 2026-12-27 both phones, the PC and the Mac answered; the debug app is on both phones. The test folders, tasks and registry entries of the earlier runs are gone from the PC, so the test setup is made again.
- The old drivers still exist — `~/.cache/veles127` is there, and the temporary folder of the other run was copied to `~/.cache/veles102` and compared as equal.

Constraints:
- Unit tests never sleep and never read the wall clock; the clock is injected (`.agents/rules/repo-no-time-based-tests.md`).
- New functions score at most 15 (`.agents/rules/repo-cognitive-complexity.md`).
- No instruction file, skill or configuration file names an issue number, a project or a login (`.agents/rules/repo-project-board.md`).
- `.agents/harness/` and `openspec/schemas/superspec/` are not edited (`harness-read-only`, `docs/openspec-workflow.md`). A rule for one planning file goes to `openspec/config.yaml`, a rule about asking to `openspec/decision-policy.md`.
- The body of `.agents/hooked-rules/repo-real-device-testing.md` names no tool or command (`openspec/specs/real-device-testing/spec.md`). The root `AGENTS.md` stays within 40 lines.
- Every test file of the extension is listed in `web-extension/package.json` `scripts.test`.
- No new dependency (`openspec/decision-policy.md`).
- The macOS test app keeps its identity and its Bluetooth grant (`.agents/rules/native-bridge-test-app-tcc.md`, `.agents/rules/repo-signing-keys.md`).
- Committed evidence is not changed: `docs/evidence/otp07-follow-up/` and the Gate C folder have checksums.
- A new capability needs `docs/dev/specs/<capability>.mdx` and its entry in `docs.json` (`docs/documentation-site.md`).
- The repository is public: no serial, host name, address, fingerprint, code, key, account name or personal path.
- A changed tool that drives Chrome is run in a real Chrome with real phones (`.agents/hooked-rules/repo-real-device-testing.md`).
- The phones and computers are shared: agree with the threads that use them before a run.

## Approach and alternatives

Extend the existing device matrix tool: the outside actions that a separate Python driver did at each `pause` become steps of the case, run by the same process.

- **Copy the Python and shell drivers into the repository** was considered. It is less work, but it keeps two programs that talk through printed step names, a wrong name shows only when the run reaches it, and it would be a second harness beside the first. Rejected: the issue asks to build on what exists.
- **Extend `native-bridge/host/scripts/accdrv`** was considered. It drives one computer from that computer, has no phone or page control, and its hashes are part of recorded evaluator state. Rejected.
- **A lock file with a process id** was considered. It leaves a stale file after a kill, and taking it over is a race. The abstract socket has neither problem. It works on Linux, where the tool runs; on another system a run with real devices is refused.

## Key Decisions

- Owner, 2026-12-27, device changes: "All, but no reboot (Recommended)".
- Owner, 2026-12-27, earlier answers in the checklist: "Yes, as standing answers (Recommended)".
- Owner, 2026-12-27, where answers for one task are recorded: "Your comment on the issue (Recommended)".
- Owner, 2026-12-27, a Mac case that cannot run: "Wait for the Mac".
- Only drivers that ran on a real device enter the repository. A driver that cannot be run is left out and named with its reason.
- The windows after an ending stay as long as they were. Time is saved before the ending, in reading the phone's screen and in ending the host observer when it has seen what it needs.
- A fixed wait has one of two kinds, and both need a reason: `delay`, where the delay is what the case tests, and `quiet`, a window that shows that something does not happen.
- A long run is one whose fixed waits add up to 60 s or more. It needs a passed rehearsal of the same case, tool, configuration and installed builds. There is no switch to skip this.
- A rehearsal writes `rehearsal.json` and never `judgement.json`, so no check can take it for evidence.
- Whatever an outside action changes is put back when the run ends, also after a failure.

## Work decisions

Design: detailed — the rehearsal's meaning for steps that need time, the identity of a rehearsal and the split between tool and private configuration could be decided in incompatible ways.
Planning: detailed — the policy has no tasks-only row, and the tasks share interfaces.
Execution: direct — the modules share types and the device runs share the same phones and computers.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the assumptions that the approach rests on were tested before the design.
- Reversible: holds — no requirement is removed or renamed, no stored data changes, and the test setup on the devices is put back.
- No staged review required: holds — the owner answered the open questions, and no planned step is an Ask or Stop.

Re-check: holds
Batched review: 5 rounds, capped

## Decided without you

- Review mode: batch, by the criteria.
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds
- Batched review: 5 rounds, capped
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Fixed after the last round, by the author: the observer and the traces ended with the last step and would have lost the second host's exit and late link ends; now the run cleans up, waits for the exits, waits a tail of 10 s and then ends the observation (design D4, plan Tasks 7, 9, 10 and 12, the spec).
- Low findings of the check round, not fixed in the plan, to be taken in the implementation:
  - `ComputerControl` needs `hostExits()`, the exits read so far, for the wait before the stop file is written (plan Task 6).
  - `observe` deletes an old stop file first; an observer that ended before it was asked to, and a case with `times` that saw no host, make the run not clean (plan Tasks 6 and 7).
  - A case with `times` or `sample` also writes `clock.json` with the offsets before and after (plan Task 9).
  - `tailLeft` counts from the clean-up alone, since the ending is on the computer's clock (plan Task 7).
  - A rehearsal reports a missing exit or link end as a failure; after a signal the tool ends the observer and restores at once; after a failed step it follows D4 as usual (plan Task 9).
- The codes of the cases come from posted bank notifications, not from the app's Test screen: its code for phone B reached the page in only 11 of 27 committed runs.
- The issue has no Start section and no task file, so there was no reconcile step. The issue text is the task.
- The step times in the assumptions come from private raw logs, not from committed evidence.
- The first wait for the phones is 150 s instead of 60 s, and `force-stop` no longer expects Veles's own notification to stay, because Android removes an app's notifications when it is stopped.
- Low findings of the branch review left open: an interrupted `remove-phone` can block later runs, a clipboard without text is not restored, a failed `device-setup` prints some output of the computer.
- Follow-up issues: #264, #265 and #266 for the owner's decision of 2026-12-28, #267 and #268 for the two failing cases.
- Head review, round 1: two high and five low findings fixed. Low, documented and not changed: `setHint` has no opposite; the extension stores the real address when it next connects.
- Head review, round 2: no critical or high finding, one low finding fixed.
- The fixes of the head review are in the tool and have unit tests. No case ran on a device again after them.

## Questions to the owner

### 2026-12-27: Changes on the devices

Question: which changes may the runs make on the two phones, the PC and the Mac: all but no reboot (recommended: Bluetooth off and on, test Chrome and test host ended or replaced, debug-app pairing data deleted, a phone permission revoked and restored, everything put back), the same without Bluetooth switching, or only what the closing cases need?

Answer: "All, but no reboot (Recommended)"

### 2026-12-27: Standing answers

Question: may the checklist list the earlier answers (never reboot, swipe lock only, the listed test changes are fine) as standing answers for later tasks (recommended), only "never reboot", or none?

Answer: "Yes, as standing answers (Recommended)"

### 2026-12-27: Place of the answers for one task

Question: where are the answers recorded before a task is set to Ready: the owner's own comment on the issue headed "Owner input" (recommended, since planning can check its author), or a section in the issue text?

Answer: "Your comment on the issue (Recommended)"

### 2026-12-27: Mac cases that cannot run

Question: when a Mac case cannot run because the Mac is asleep, locked or away: ship with Windows only (recommended), wait for the Mac, or do not use the Mac?

Answer: "Wait for the Mac"

## Open Questions

None.

### 2026-12-28: Accessibility permission for the Mac toolbar case

The `toolbar` case on macOS fails because the script over SSH has no Accessibility permission (System Events, error
-10003). Only the owner can grant it, under System Settings > Privacy & Security > Accessibility. Options: grant it, or
run the case on Windows only and list the Mac variant as not run.

Answer: "I'll grant it (Recommended)".

### 2026-12-28: When real devices are needed

The owner asked why the task runs all cases on real devices, and whether automated tests can cover them.

Options: finish the full set as planned, or run only what the review fixes touched, change the rule and move the cases into
automated tests in follow-up issues (recommended). The second narrows an evidence requirement, which the issue's acceptance
excluded.

Owner: "create rules to require real device tests only when we [code] changes touch logic related to the contract with the
devices", then on the summary with the five proposals for 5-minute checks: "We need to do all."

The five proposals: (1) run only what a change affects, with one short check, on one computer, and the full set only before a
release; (2) one session for several cases; (3) page and protocol cases on the simulated host; (4) shorter code expiry in debug
builds only; (5) rehearsals that stay valid longer. The rule as the owner saw it before this answer: the four areas of the
contract, only the affected cases, 5 minutes or less, the full set before a release or when a new version of an operating system
needs checking, and a case without its automated test still runs on a device. The agent added a new version of Chrome.

Effect: the rule changes here, with the part of (1) that needs no tool. Follow-up issues: the command that finds the affected
cases, the short check, (2), (4) and (5); (3) for the extension and host cases; automated tests for the Android cases. The remaining device
work of this change is one short check of what the review fixes touched.

### 2026-12-28: Mac in the last device check

Owner: "For the real device check in this PR, can you use only Windows machine and skip Mac?" So the check after the review
fixes runs on Windows only. This replaces "Wait for the Mac" for that check. The pull request says what did not run again on
macOS: every case after the review fixes, with the changed script that finds the replaced host. The Mac is only put back.

An agent that ran no case then checked the records and found that three rehearsals on macOS had passed wrongly before the
review fixes (`connect-to-absent-phone`, `kill-open`, `kill-scheduled`). With the owner's decision they stay without a valid
run on macOS; the record and the pull request say so.

Decided by the agent: `close-host-killed` does not run in full on Windows, because its rehearsal fails and a long run without a
passed one is refused. It stays in the set with an issue, as task 6.4 says for a failing case. `expired-code` and
`locked-default-policy` ran in full on Windows only: what they check is on the phone.
