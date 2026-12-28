## Design Summary

Issue #125 collects what the native bridge (OTP-24) left unproven before Gate D: 24 physical cases that Chrome owns, four direct end-of-input cases, the tools that
these cases need, and a few review findings. The change has five parts.

1. **Host fix.** `--parent-window=<handle>` is refused outside Windows.
2. **Trustworthy evidence files.** One helper writes every evidence file completely and reads it back. The source anchor works again on this repository: today
   it refuses every checkout, because the tree holds symlinks.
3. **A complete driver.** The tested driver in `native-bridge/host/scripts` gets what it lacks: a phone rig from the command line, a relay that records the last
   output of the bridge, a Windows monitor from the Windows audit log, a before/after comparison on macOS, window and endpoint checks, and the conditions radio off and service held.
4. **Runs on one frozen commit**, on Windows and macOS with two phones: 21 of the 24 cases and the four direct ones. Three cases are owner exceptions.
5. **Ledger, matrix, adjudication by an agent that ran nothing, and the owner's decision.**

## Outcome

Outcome: ready
Authority: the start instruction of the conductor run names issue #125 as the task; the issue lists the scope and its limits; the owner answered the four open
questions on 2026-12-27, see "Questions to the owner".
Assumptions:
- The Windows audit log names path and process of a file write (4663) and of a registry value (4657), without a kernel driver — probe on the PC, 2026-12-27, with
  success auditing for File System and Registry and a global audit rule for Everyone. A new key without a value shows only as a request (4656), and only with Handle Manipulation on. About 9,100 events
  came in seconds and the log holds 20 MB, so loss must be checked. All settings were restored and read back.
- A relay between Chrome and the bridge keeps the Bluetooth permission on macOS when it starts the bridge as its own responsible process — probe on the Mac, 2026-12-27: ready, scan started, scan stopped, `shutdown_complete`; macOS named
  `me.nagaev.veles.debug` and asked for nothing. The relay saw the last bytes, the end of the output and exit code 0.
- The debug fixture on the phone already counts what is needed: the MTU of each link and every write that arrives, accepted or not — `SyntheticTransportFixture.kt`,
  `SharingGattServer.kt`. It writes them only at the end; the live file lacks them.
- `start_scan` takes any service UUID, so the bridge itself can show that an unrelated advertiser is on the air — `src/winrt.rs`, `src/macos.rs`.
- The error event has no native code, only `code`, `recoverability` and `stage` — `src/protocol.rs`. `stage` `radio_off` comes from `RadioState` 2 or `BluetoothError` 1 on Windows and
  from the power state on macOS — `src/winrt_map.rs`, `src/macos_map.rs`.
- A second program can hold the phone's service on Windows — `docs/evidence/otp07-follow-up/273add6/windows.md` F2, with `w10-exclusive-process-v4.ps1` in the repository.
- 640 of the 642 script tests pass. The two others fail because the anchor refuses the tracked symlink `.claude/rules` — run of 2026-12-27.
  Git on Windows writes a symlink as a file that holds the link text, so a hash of the link text is the same on all three computers.
- PC and Mac answer, both phones are attached, and the Mac has `adb`, Rust 1.98 and Python 3.11, the PC Rust and Python 3.15 — read-only probes, 2026-12-27.
- Part of the retained evidence is gone: the archive folder that the issue names no longer exists in this container, and the macOS archive `a279242f…` was not found on the Mac. The three Windows
  archives are on the PC and match their digests.
Constraints:
- No case is weakened to get a PASS; old results are never raised or rewritten; failed and blocked runs are kept — issue #125.
- The outcome of a request at an abrupt end is `unknown` — owner decision of 2026-11-02, `native-bridge/host/acceptance/cases.json`.
- macOS runs use `VelesOtpDebug.app` with its recorded requirement, started by Chrome; no permission reset, no ad-hoc signing — `.agents/rules/native-bridge-test-app-tcc.md`.
- Signing keys are reused; no uninstall and no data clear on the phones — `.agents/rules/repo-signing-keys.md`, `android/AGENTS.md`.
- No wire change and no new dependency — `openspec/decision-policy.md`. ProcMon is not authorized — issue #125.
- Raw logs of the whole computer stay private — issue #125. A published file holds no code, key, installation id, address, label, account name, serial number or raw handle.
- Unit tests use injected clocks; new functions score at most 15 — `.agents/rules/`.
- Release identity, installation and notarization belong to #103 and #89.

## Approach and alternatives

Chosen: finish the existing driver, because its cases, its anchor and its validator are the ones that the issue names.

- **The connector tool of #127** (`web-extension/test/device-matrix`): rejected. It has no source anchor, and it cannot see the process side.
- **Repair the experimental ETW tools**: rejected. They could not name existing registry roots, the second attempt lost 1,250 events, and the audit log gives the paths directly.
- **A relay in every run**: rejected. It is not the launch that production has, so each case that needs it also runs without it.
- **A native code in the error event**: rejected. It would change the wire contract. The code is read from the operating system beside the bridge, and labelled so.

## Key Decisions

- The four owner decisions of 2026-12-27 are under "Questions to the owner".
- A case with an abrupt end has two runs: one through the relay, which proves the last output, and one without it, which proves the production launch. The row needs both.
- On macOS the result about files and app registration is `none_left_in_compared_places`. It is a different word, so that nobody reads it as "nothing was written".
- Three rows are owner exceptions: no adapter on Windows, no adapter on macOS, service held on macOS.
- The ETW tools are retired. Their findings go into the ledger: inconsistent time stamps in the default XML, unresolved registry roots, 1,250 lost events and 33 lost buffers, no overlap of the pointer sets.
- The missing archives are recorded as missing. The four direct cases run again on the frozen commit. The two old Windows records are published after a privacy review; the loss of the old macOS records is part of the question to the owner at the end.
- The macOS radio is switched by a small program inside the approved test app, because it hung outside of it — `docs/evidence/otp-257-radio-off/`.
- Live window and endpoint checks run before the trigger. A check after the bridge has ended proves nothing.

## Work decisions

Design: detailed — the relay's meaning for a verdict, the loss rules of the monitor and the form of a matrix row could be decided in incompatible ways.
Planning: detailed — the opt-in for tasks-only planning is absent, and the runs depend on the tools, the review and one frozen commit.
Execution: direct — the tools share the driver's modules and the runs share the same phones and computers.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the choices that could invalidate the runs were settled by the owner's answers and by probes on both computers.
- Reversible: holds — two capabilities are added, nothing stored changes its form, and each run restores the settings that it changes.
- No staged review required: holds — no new dependency, no contract change, the disruptions are already answered, no owner instruction for staged review.

Re-check: holds
Batched review: 3 rounds, clean

## Decided without you

- Review mode: `batch`, by the criteria.
- Re-check: holds
- Batched review: 3 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews and the head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The write monitor may name the machine registry hive once, to read a key's last write time; the guard test still forbids it everywhere else.
- Issue #125 has no Start section and no task file, so there was no reconcile step. The issue text itself is the input.
- The two failing script tests are fixed in this change, and all script tests of the host run in CI. Today CI runs only one of the five files.
- The cases get stricter: window and endpoint checks in every Chrome case, radio off with a running scan and a link, and refused old handles after a reopened port.
- The wording of the release workflow about blocked acceptance cases changes to point to the matrix.
- Apply: the Windows audit monitor enlarges the Security log while it is armed and restores it (the owner was asked about the size later and kept it).
- Apply: a matrix row that was run again names its own frozen commit; only the three rows the adjudication refused were run again.
- Apply: the anchor files match the phones' serial numbers only through file names that the repository already publishes.
- Apply: a relay run's private output bytes are not kept; records without `launch.kind` are refused.
- Apply, deferred: the per-run scratch folder is not removed; the Windows capture holds only mixed counts of allowed and requested entries; the validator gives `PARTIAL` for a declared `FAIL` whose only defect is `pipe_not_observable`.
- Apply, deferred (second adjudication): one capture note of the held-service case is wrong; its recovery capture has no phone identity and no bytes were sent over the recovered link.
- Head review: the retained records held unsalted hashes of the login names and the Mac's adapter address, and published the digests of the original `run.json` files, which would confirm a guess of them; both are removed from the files.
- Head review: the lists of installed Chrome host names are hidden behind a count and an unkeyed SHA-256, which someone who can guess every name could confirm; it is left, because installed software is not an identity that the spec keys. The same holds for the unkeyed `snapshot_sha256` of the macOS registration captures.
- CodeQL flags 5 high alerts that `master` also has; a code-scanning rule added on 2026-12-28 makes them block the merge, so they are fixed in this change (test code only).

## Open Questions

None. The owner's final decision about the matrix is asked for after the adjudication.

## Questions to the owner

### 2026-12-27: Windows, showing that the bridge writes nothing

How may the test show that the bridge writes no files and no registry keys on Windows? Options: the Windows audit log for a few minutes per run, then restored; a before/after comparison only; ProcMon.
Answer: "Windows audit log (Recommended)".

### 2026-12-27: macOS, showing that the bridge writes nothing

Watching file activity on the Mac needs the administrator password. Options: type it for each session; a before/after comparison only, which is weaker.
Answer: "Before/after comparison only".

### 2026-12-27: Limits of the runs

Do the limits of #127 hold here too: Bluetooth of both computers off and on, test processes ended, no restart, and no run without an adapter on either computer or with the service held by another program on macOS, recorded as owner exceptions?
Answer: "Yes, same limits (Recommended)".

### 2026-12-27: Which bridge is tested

Options: a build of the frozen commit, unsigned on Windows and in the `VelesOtpDebug` test app on macOS, with a short repeat on the signed installed version in #103; or wait for a signed version.
Answer: "Build of the frozen commit (Recommended)".

### 2026-12-27: Windows, a new registry key leaves no event

Found in the trial: the Windows audit log records a changed value and a deleted key, but nothing when a program creates a new key by
its path. The monitor's control for this fails, so no Windows run can be judged. Options: add a before/after comparison of the
user's registry key names; accept and record that the creation of an empty key is not seen; allow ProcMon.
Answer (2026-12-27): "Accept the gap" (records state that creating an empty key is not seen).

### 2026-12-27: macOS, folders that the comparison cannot read

Found in the trial: macOS refuses the test job 311 folders of the user's temporary folder and of `~/Library` (Apple's and other
apps' data). The design says an unreadable place blocks the case. Options: compare the rest and record these folders as not
compared; give the test job Full Disk Access; leave the macOS file observations unmeasured.
Answer (2026-12-27): "Skip and list them (Recommended)" (a refused folder named after the bridge still blocks).

### 2026-12-28: Windows, the Security log keeps its larger size

A 20 MB Security log wraps within a second while Chrome starts, so the monitor enlarges it to 256 MB and puts the limit back.
Found in the trial: Windows keeps the larger file (159 MB then) until someone clears the log, which the tooling never does.
Options: accept the larger file; do not enlarge it, so that the Windows write observations stay unmeasured when events are lost.
Answer (2026-12-28): "Yes, keep enlarging (Recommended)".

### 2026-12-28: how a pending send is proven when a phone's link fails

The design wanted a send that was open when the phone took the drop command. In the runs the link ends about 1.2 s later, and the
host queues at most 0.4 s of sends for one link, so no send can be both. A trial that kept sending saw the open sends fail with
`send_failed` / `link_lost`. Options: count a send as pending when another one was answered `sent` after it was posted and it then
ended with the link loss (recommended; a new freeze); keep the rule and leave the row not passed.
Answer (2026-12-28): "Change the rule (Recommended)".

### 2026-12-28: the secret scan and the anchor files

An anchor lists each tracked file with its SHA-256, and the generic key rule of gitleaks flags 62 of those lines, where a path
contains a word such as `key`. All 62 values are the hashes of the files. Options: a narrow exception for such lines of the
anchor files (recommended); leave the scan, so that the anchors cannot be committed and no row can be validated again.
Answer (2026-12-28): "Add narrow exception (Recommended)".

### 2026-12-28: names of installed software in the records

The Windows records listed the other Chrome native-messaging hosts of the PC and the macOS records the folders that macOS
protects, some of third-party apps; the repository is public. Three runs were not confirmed by the adjudication. Options:
record counts and hashes and run all cases again (recommended); publish the lists and repeat only the three runs.
Answer (2026-12-28): "No reruns. Hide the names in the existing files and continue with the." (the answer ends there).
So the names were replaced in the stored files (`docs/evidence/native-bridge-acceptance/redaction.md`), the pushed history
never held them, and the three rows stay open.

### 2026-12-28: the matrix and its three open rows

Question after the adjudication: accept the matrix (22 rows passed, 3 owner exceptions, 3 open: scanning hygiene on both
platforms and recovery from the held service on Windows) and file a follow-up; keep issue #125 open; or fix the test tool
and run the three rows again. Answer (2026-12-28): "Fix and rerun the 3 now".

### 2026-12-28: acceptance of the matrix

Question after the rerun: accept the matrix (25 rows passed, 3 owner exceptions, none open) with its limits: a direct run does
not show the bridge's last output; macOS files and registrations are only compared before and after; one Windows run of the
explicit shutdown failed to connect a phone, cause unexplained; the Windows binaries of the two commits differ by hash.
Options: accept and file an issue for the connect failure (recommended); accept without an issue; do not accept.
Answer (2026-12-28): "Accept, no issue".

### 2026-12-28: the branch history

Question after the head review: earlier pushed commits of the branch still hold the unsalted hashes of the login names and
the Mac's adapter address, and digests that help to guess them; a squash merge keeps them out of `master`, but they stay
reachable through the pull request. Options: leave the history (recommended); rewrite and force-push; rewrite on a new
branch with a new pull request. Answer (2026-12-28): "Leave history (Recommended)".

### 2026-12-28: the failing emulator test on PR #270

Question: the required `ci-ok` of #270 failed on `AppEndedTest.aCrashedAppSharesAgainInANewProcess`, a test that #272
added, that also fails on `master` and that the change does not touch. Options: rerun the job and file a follow-up issue
(recommended); fix the test in #270; wait for a fix elsewhere. Answer (2026-12-28): "Rerun + file issue (Recommended)".
The follow-up is #274.

### 2026-12-28: CodeQL blocks the merge of PR #270

Question: a new code-scanning rule on `master` blocks #270 on 5 high CodeQL alerts in two test files that the change
touches. Options: fix them in #270 (recommended); the owner dismisses them; the owner relaxes the rule. Answer
(2026-12-28): "Yes, fix it here".
