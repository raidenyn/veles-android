## Design Summary

A change that touches the contract with real devices is checked on them in 5 minutes or less. The device matrix tool gets four things:

1. A **command that names the affected cases**. It takes a base commit, compares the changed files with a committed table, leaves out the cases that automated tests cover in full, puts one short `smoke` case first, and prints the expected time and the command to run.
2. **One session for several cases.** The page and its links go from one case to the next. A case that needs a fresh start says why. A failed case is put back before the next one starts. Each case keeps its own record and verdict.
3. **Rehearsals that stay valid longer.** A rehearsal depends on the case, the steps, scripts and settings that the case uses, and the installed builds. Nothing else ends it.
4. **A shorter code expiry in debug builds**, with short variants of the two half-hour cases. The long cases stay as they are, for the full set before a release.

## Outcome

Outcome: ready
Authority: issue #264, which the conductor's start instruction names as the design approval; the owner's decision "We need to do all" of 2026-12-28 on the five proposals, recorded in `openspec/changes/archive/2026-12-28-speed-up-device-runs/brainstorm.md`; and the owner's answers of 2026-12-28 below.

Assumptions:
- Smoke and the affected cases of a typical change fit in 5 minutes — the seconds in `docs/evidence/device-runs/rehearsals.md`: on Windows `stop-app` took 48 s and `delivery` 11 s as rehearsals, and `kill-host`, which is close to `smoke`, 35 s. With their real fixed waits and one start the sum is about 200 s.
- A link can stay open between cases — `steps.ts` keeps the page and its ports in the `Run`; the tap reports through a binding of the browser context, which can be set only once per context, so the session must own it and each `Run` reads from it.
- Most cases can take over a page — 30 of the 45 case files begin with the same three steps (`open`, `text` "Connector ready.", `phones` 2), and 16 of these also end with the same six steps, their windows and forbidden messages included (counted in the case files; `after-disconnect` has the same steps with a window of 65 s, which is its check). Of the 19 cases that are not automated, 9 are among the 16.
- What a case uses can be known before it runs — each step name has one implementation, each phone and computer action has a fixed script per platform (`computer.ts` `ACTIONS`), and Node loads modules on request, so a run can also check what it really loaded.
- The extension needs no change for a shorter lifetime — it takes the remaining lifetime from the record and only caps it at 600 s (`web-extension/src/delivery/`).
- A release build can be shown to lack the switch — `releaseHookGuard` scans the minified release APK for forbidden strings and runs in CI (`.github/workflows/check-android.yml`).
- The debug app can be updated on both phones with its data kept — the debug app is on both phones; the signing certificate is compared before the installation.

Constraints:
- Unit tests never sleep and never read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- New functions score at most 15; `case.ts` `fixedSeconds`, `computer.ts` `parseObserver`, `device-steps.ts` `quiet` and `run.ts` `execute` are close to the limit (`.agents/rules/repo-cognitive-complexity.md`).
- No instruction, skill or configuration file names an issue number, a project or a login (`.agents/rules/repo-project-board.md`). The known faults stay in `coverage.json`, which already names them.
- The body of `.agents/hooked-rules/repo-real-device-testing.md` names no tool and no command (`openspec/specs/real-device-testing/spec.md`).
- `.agents/harness/` is not edited. Signing keys are never made, replaced or committed.
- Every test file of the extension is listed in `web-extension/package.json` `scripts.test`. No new dependency.
- A new capability needs `docs/dev/specs/<capability>.mdx` and its entry in `docs.json`.
- The repository is public: no serial, host name, address, fingerprint, code, key or personal path.
- A driver is committed only when it ran on a real device (`openspec/specs/device-case-runs/spec.md`).
- Standing answers of the owner: no reboot, the swipe lock only, and everything that a run changes is put back (`docs/device-runs.md`).
- The phones, the computers and the emulator are shared: agree with the threads that use them before a run.

## Approach and alternatives

Extend the device matrix tool and keep its judge.

- **Affected cases from a table of paths** (chosen). Ordered rows of path patterns, each with topics; a topic names its cases. Every root of the contract ends with a wide row, so a new file is covered without an edit. Reading the affected cases from the import graph was rejected: three languages, and an import does not say what a device must show. Labels in the source files were rejected: they spread the table over about 200 files.
- **One session that hands the page over** (chosen). Running each case in its own process with a shared browser was rejected: each start connects both phones again, which is the time to be saved. Joining the steps into one long case was rejected: it has one verdict and one record, and one failure ends everything.
- **The ordinary ending runs once per chain** (chosen). Each case that hands its page on leaves its last six steps to the end of the chain, and its verdict also needs that ending. Running the ending in every case was rejected: it ends both links, so the next case would have to connect again.
- **Rehearsal identity from used files** (chosen), with the rarely used steps in modules of their own, loaded when a case needs them. A hash of all files with a list of exceptions was rejected: an edit of one step would still end every rehearsal.
- **A lifetime in the debug source set** (chosen). A `BuildConfig` flag was rejected, since the code would still be in the release sources. A moved clock was rejected, since the case would no longer test the expiry on the phone's own clock.

## Key Decisions

- Owner, 2026-12-28, computers for the device runs of this task: "Windows PC only (Recommended)".
- Owner, 2026-12-28, a case that cannot run: "Wait and ask you here (Recommended)".
- Owner, 2026-12-28, time of the device runs: "Any time (Recommended)".
- Owner, 2026-12-28, the debug app: "Install the app after all", which replaces the earlier answer "No new app".
- An automated case is never chosen, as the issue says. The smoke case always runs when the contract is touched, so such a change still meets real devices.
- The smoke case has a killed host as its lost connection. It is the only loss that needs no person, ends in seconds and passes on Windows and macOS.
- A switch that shortens the lifetime can only shorten it. It is held in memory, so a restart of the app removes it.

## Work decisions

Design: detailed — the hand-over between cases, the verdict of a case without its own ending, and what counts as used by a case could each be decided in incompatible ways.
Planning: detailed — the policy has no tasks-only row, and the tasks share interfaces.
Execution: direct — the parts of the tool share types, and the device runs share the same phones and computer, so nothing is gained by running them side by side.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the assumptions that the approach rests on were read from the code and from recorded runs before the design.
- Reversible: holds — no requirement is removed or renamed, no stored data changes, and what a run changes on a device is put back.
- No staged review required: holds — the owner answered the open questions, and no planned step is an Ask or Stop.

Re-check: holds
Batched review: 3 rounds, clean
Re-check: holds (apply)

## Decided without you

- The issue has no Start section and no task file, so there was no reconcile step. The issue text is the task.
- Review mode: batch, by the criteria.
- Re-check: holds
- Batched review: 3 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- `docs/device-runs.md` said that a change to the contract runs the affected cases also when they are automated. The issue says that such a case is not chosen. The page and the rule now say the latter, together with the smoke case.
- No device case installs the bridge. For a change of an installer the command names the cases about how Chrome starts and ends the host, and prints a note that the installation itself needs a check by hand.
- `pair-phones` needs phones without a pairing and is part of the test setup, so it cannot run in a check of one change: on paired phones it fails and leaves one unpaired. A new case `pair-again` removes a phone and pairs it again, and the command chooses that one.
- A known fault can name the platform on which it holds, so that the case still runs on the other one.
- The macOS times stay estimates from the recorded rehearsals, since this task uses the Windows PC only.
- Apply, whole-branch review: 3 rounds, clean after the third (round 1: 3 high and 7 low; round 2: 2 low, fixed; round 3: nothing).
- The two short expiry cases restart both apps and the browser before they open the page: the page keeps five codes and drops the one that expires first, so codes of earlier runs pushed out the short one.
- For the device runs, a swipe lock and the sensitive-notification setting were turned on for phone `a` and put back afterwards.
- The path table also leads the debug and release sources of `session` and `delivery` to cases, and a folder with the records of an earlier run is refused.
- The documentation page of the new capability is added after the archive, when the specification it shows exists.
- `openspec validate --strict` warns that one requirement is longer than 500 characters, as the main specification already is.
- The first device runs were made before the fixes of the review and of the first verification. After the head review the typical change and the short locked case ran again on the current tool. In the first of those sessions `smoke` was not clean once (phones not both back within 60 s after the host was killed); run again it was clean, and the cause is not known.
- Left open, minor: a refused gate ends with "run again:" and no names; `restore()` has a parameter without a caller.
- Head review, round 1 (0 critical, 2 high, 3 low), all fixed. The short locked case takes a lifetime of 50 s, not the 90 s of the design, to end in under 3 minutes.
- Head review, round 2 (0 critical, 0 high, 4 low): two fixed. Left open: the line about a case that fails today names no computer; the console gives the reason of a fresh start, not of a failure, for a case that was not clean.

## Questions to the owner

### 2026-12-28: Computers

Question: which computers may the device runs of this task use: the Windows PC only (recommended), or the PC and the Mac?

Answer: "Windows PC only (Recommended)"

### 2026-12-28: Debug app on the phones

Question: may this task install a new debug app on both phones for the shorter expiry?

First answer: "No new app". The project's rule that a driver is committed only when it ran on a real device made this conflict with the issue, so the agent asked again: install the app after all (same key, data kept, both short cases once, about 5 minutes), or leave the short cases out?

Answer: "Install the app after all"

### 2026-12-28: A case that cannot run

Question: when a device case cannot run: wait and ask here (recommended), or ship without it and say so?

Answer: "Wait and ask you here (Recommended)"

### 2026-12-28: Time

Question: when may the runs use the devices?

Answer: "Any time (Recommended)"

## Open Questions

None.
