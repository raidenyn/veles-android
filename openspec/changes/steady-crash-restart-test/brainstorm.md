## Design Summary

`AppEndedTest.aCrashedAppSharesAgainInANewProcess` fails for two unrelated reasons. Both are in the tests and in Android 13, not in Veles.

1. **After the crash** (`master`, run 52281328891): Android itself sometimes drops the pending restart of the sharing service. The test now fixes the two states of Android that decide this: the memory level, and whether the app counts as idle.
2. **In the setup** (pull request #270, run 52322949122): the test taps the share switch while it is on, which turns sharing off. The test now taps the switch only while it is off.

A wait that fails also prints what Android did with the app's processes and services. CI keeps only the main log, and that is why the cause was not visible there.

No product code changes.

## Outcome

Outcome: ready
Authority: issue #274, which the conductor's start instruction names as the design approval. The rest is internal structure of tests, which `openspec/decision-policy.md` leaves to the agent.

Assumptions, each tested on 2026-12-29 with the API 33 `google_apis` x86_64 image, revision 17 (the image kind of CI), in a container of its own:

- Android drops the restart — the first run after a cold boot failed with the message of CI. The event log shows the order: the crash; `am_schedule_service_restart` for the listener and for the sharing service; `am_uid_running`; `am_proc_start` for the listener; 17 ms later `am_stop_idle_service` for `SharingService` ("Stopping service due to app idle"); 6 ms after that `am_proc_bound`. No code of the app had run yet. The app's uid counts as idle from the start of the process until the process reports, and a computation of the priorities in that time stops the service.
- The moment can be held open — with zygote stopped after the crash and the memory level changed meanwhile, the restart was dropped in 10 of 10 crashes. `probes/hold-restart.sh` does the same beside the real test: the unchanged test failed with `Not within 60000 ms: sharing runs in a new process`, and the log had one `am_stop_idle_service`.
- An app on the temporary allowlist of the idle limits keeps its restart — with `cmd deviceidle tempwhitelist` 0 of 10 were dropped under the same conditions, and the changed test (`probes/prototype.patch`) passed 3 of 3 times beside `hold-restart.sh`.
- Memory pressure alone can break the bound of 60 s — Android puts off a restart by 10 to 30 s for each service that waits, and the log showed `am_schedule_service_restart` with 69879 ms for the sharing service. `cmd activity memory-factor set NORMAL` stops this. The revoke test waits for a restart too.
- The setup taps the wrong thing — "Turn on sharing first." shows whenever sharing does not run, also with the switch on. The setup reads the screen twice: when "Start again" appears between the reads, the first read misses it and the second taps the switch, which is on. A probe that forced this order got `tapped=true`, sharing did not run in 8 s, and the stored setting was `enabled=false`. The logcat of the CI failure agrees: the app never registered its Bluetooth service, which "Start again" would have made it do.
- No tap is lost — 16 of 16 taps took effect, at once and on a quiet screen. So one tap stays enough.
- The accessibility tree of the test can be an old copy — after a tap it still showed the switch as before. `AccessibilityNodeInfo.refresh()` reads the state again.
- The shell of `UiAutomation` may run the commands — uid 2000 ran `memory-factor` and `tempwhitelist`, and the changed tests used them.
- The changed tests pass — two runs of the whole module, the first right after a cold boot: 4 of 4 each, 28 s and 24 s. Afterwards the allowlist was empty and the memory level was Android's own again.

Constraints:
- An emulator test waits for a named state with a bound, contains no fixed wait and puts back what it changes (`openspec/specs/device-case-coverage/spec.md`).
- Unit tests never sleep and never read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- New functions score at most 15 (`.agents/rules/repo-cognitive-complexity.md`). detekt allows fewer than 15 functions in one class (`android/config/detekt/detekt.yml`); `Phone` has 14.
- `web-extension/test/device-matrix/coverage.json` names the tests by file and name, so the test names stay.
- `verify/test/workflow-contracts.test.mjs` fixes the emulator script of CI, so the workflow stays as it is.
- No instruction file or configuration names an issue number (`.agents/rules/repo-project-board.md`).
- A new test must notice broken product code (`openspec/specs/device-case-coverage/spec.md`): the break with `START_NOT_STICKY` must still fail.

## Approach and alternatives

**Fix the states of Android that the result depends on.** The test shows what Veles owes: a sticky service that comes back in a new process. Whether Android 13 drops the restart is chance, and Veles has no part in it.

Alternatives:
- A longer bound: does not help, a dropped restart never comes.
- Repeat the crash when the log shows the drop: hides a chance result behind a loop, and reads a log format in the assertion.
- Accept a dropped restart as a pass: then the break with `START_NOT_STICKY` passes too.
- The permanent allowlist (`cmd deviceidle whitelist +<app>`): works too, but it stays on the emulator when a test dies. The temporary one ends by itself.

## Key Decisions

- The memory level is fixed in the setup of all tests; the exemption is given only in the crash test, just before the crash. The other tests show that sharing stays off, and an exemption could hide a fault there.
- The exemption lasts 120 s, twice the bound of one wait, and `@After` removes it.
- The part of `Phone` that reads and taps the screen becomes the class `Screen`, because of the limit of detekt.
- The failure message holds only `am_…` lines of the event log with the app's name. They hold no notification text.

## Work decisions

Design: inline — one approach, tested as a prototype; nothing is left that two implementers would decide in incompatible ways.
Planning: detailed — the policy has no tasks-only row.
Execution: direct — the tasks change the same files.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the causes are reproduced and the fix has run as a prototype.
- Reversible: holds — only tests and one spec change; no requirement is removed or renamed.
- No staged review required: holds — no planned step is an Ask or a Stop.
Re-check: holds
Batched review: 2 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Batched review: 2 rounds, clean
- Re-check: holds (apply)
- Low findings of the whole-branch review left open: a killed run can leave the exemption for up to 120 s; the results of the two state commands are not checked; the event lines can hold the message of an `am_crash`, and a failing `logcat` would hide the awaited state; "up to 70 s" in a comment is one observed value.
- Follow-up issue #278: sharing can stay off after a crash on Android 13.
- No retrospective: a small change of tests.
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The issue has no Start section and no task file, so there was no reconcile step. The issue text is the task.
- No run on real devices is planned: no product code and no contract changes. `docs/device-runs.md` was read; no item of its checklist is needed.
- Finding outside this change: on Android 13 sharing can stay off after a crash of the app until "Start again" is tapped, because Android can drop the restart. Seen on the emulator only. A follow-up issue is filed for it.

## Questions to the owner

None.

## Open Questions

None.
