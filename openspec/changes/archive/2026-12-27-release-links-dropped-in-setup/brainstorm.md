## Design Summary

When a phone ends the link while the host still sets it up, macOS reports `didDisconnectPeripheral`. The host drops that
report, then asks for a disconnect that macOS never answers, and keeps the phone refused.

The host will record the report where it arrives, on the CoreBluetooth queue, in the ledger that already records radio
power-offs. The release looks there first. The ledger counts a report only for the phone it names, and only when it came
after that link's connect was issued. Everything else stays fail-closed.

## Outcome

Outcome: ready
Authority: precedent. `openspec/specs/native-link-release/spec.md` already counts "the disconnect event" and "a failed connect" as native completions; the change makes the host see them in every phase. The ledger follows `PowerLedger` of the archived change `release-links-on-radio-off`. The issue's acceptance list is the task.
Assumptions:
- The phone stays refused when it ends the link during setup — measured on the unchanged host: `sub1`, `sub2` in `docs/evidence/otp-259-drop-in-setup/before/host`; during characteristic discovery with a traced host: `crash1`.
- `didDisconnectPeripheral` arrives before the release starts, and a later cancel gets no answer — measured: `crash1`, `tsub1`; 11 of 11 cycles of `before/callbacks` with a phone-ended link.
- One link gives one `didDisconnectPeripheral`, also after two cancels, so no late report of an old link can release a new one — measured: 6 of 6 cycles in `double.log` and `pending.log`.
- At a power-off a `didDisconnectPeripheral` comes before the state callback — measured for #257 (`docs/evidence/otp-257-radio-off/README.md`).
- `didFailToConnectPeripheral` that races with a cancelled connect — NOT measured. It is a native completion by the specification; recording it changes nothing when it never comes.
Constraints:
- A release counts only through an authoritative native completion, never a state poll (issue #259, `native-link-release`).
- Vendored `bluest`: changed files need their rows in `VELES-PATCH.md`, the diff and the manifest; `verify/check-vendored-patches.mjs` proves them (`docs/reproducible-builds.md`).
- macOS runs use the one test identity and its grant (`.agents/rules/native-bridge-test-app-tcc.md`).
- Tests use no wall clock (`.agents/rules/repo-no-time-based-tests.md`); new functions score at most 15 (`.agents/rules/repo-cognitive-complexity.md`).
- Behaviour changes need a real device run, through Chrome for `native-bridge/` (`.agents/hooked-rules/repo-real-device-testing.md`).

## Approach and alternatives

Chosen: record the end of a link on the CoreBluetooth queue, in the existing ledger.

- **Note the marked error in each setup step.** Fewer lines, but three more places in `bluest` would have to mark it, and it still misses a report that arrives when the step ended for another reason: a timeout, a cancel or changed services. Rejected.
- **Let `disconnect_device` accept a report with an error.** It covers a phone that ends the link during the release, but not the measured case, where the report came before. Not needed: the ledger covers both.
- **Read the peripheral's state when releasing.** A state poll; the issue rules it out.

## Key Decisions

- The report is recorded before `bluest` broadcasts it, so a worker that the broadcast wakes always finds it.
- A report counts only for the same peripheral and only after its connect was issued.
- The existing ways in which the host notes a system-reported end stay as they are; the ledger is added below them.

## Work decisions

Design: detailed — the order between the connect, the report and the release decides whether a live link can be released.
Planning: detailed — the opt-in for tasks-only planning is absent from the decision policy.
Execution: direct — the tasks build on each other's interfaces and the device runs need the finished host.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the cause and the callbacks that the design rests on were measured before it was written.
- Reversible: holds — one requirement is added; nothing stored or sent changes, and the change is one host release.
- No staged review required: holds — no new dependency, no changed contract, no owner instruction for staged review; the devices are available.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: batch, by the criteria.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5, as the conductor's instruction and the default say.
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- The issue has no Start section and no task file, so there was no reconcile step. Its acceptance list is used as the task.
- Review round 1: 0 critical, 1 high, 2 low, all accepted and fixed. High: the Mac test run copied a folder without the protocol files that the tests read. Low: tests that would not compile before the implementation, a wrong README section name.
- Review round 2: no findings.
- The issue describes discovery. The same defect was measured one step later, while the host subscribes, so the change covers the whole setup.
- `didFailToConnectPeripheral` is recorded too, although its race was not measured.
- The evidence of the runs before the change is committed with the plan, because the logs of the last change's probe were lost.
- The worktree has no git identity, so the commits are made as `Shadow`, the author of the earlier commits.
- Apply, whole-branch review: round 1 found 0 critical, 1 high, 2 low; round 2 found none. All three are fixed. High: the `bluest` patch records did not match the source after a last import fix.
- The verify gate did not run the vendored-patch check for that change: `tooling.verify-tests` in `scripts/verify-commands.json` does not take `vendor/bluest` as input. Not changed here.
- On the Mac, one existing wall-clock test (`frozen_stdout_duplicate_request_id_rejected_bounded`) failed once in the first run and passed in 3 reruns and in every later full run. Not changed here.
- Head review: round 1 found 0 critical, 0 high, 1 low: no release-level test for a report left from an earlier link. The test is added.

## Open Questions

None.
