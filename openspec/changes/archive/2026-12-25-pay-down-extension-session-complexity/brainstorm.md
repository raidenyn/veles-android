## Design Summary

Twenty functions of the browser extension outside its connector score above the cognitive complexity limit of 15: ten in
shipped code (pairing, session, trust) and ten in tests. Split each into functions of the same file, with no behaviour
change, and remove their entries from `verify/complexity/baseline.tsv`. Before the split, new tests pin branches that
move and that no test pinned.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/222, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-connector-complexity` (the same module) are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `9b7982a`. No split or new function scores above 15, `cli.py update` removes all twenty entries and adds none, and `cli.py check --full` passes.
- The split keeps behaviour: in the clone `npm test` passes with the same 1474 tests as before, each with the same number of assertions, and 15 new tests that pass before and after the split. `./gradlew sessionLoopbackCheck` passes: the real Kotlin phone engine against the split client, enrollment and Gate B journeys included.
- Old and new code agree on random input: 300 000 bodies through `requireBody`, 200 000 envelopes through the contract oracle and 20 000 stored snapshots through `ChromeTrustRepository`, the order of its store calls included.
- The tests notice a broken split: of 57 deliberate faults in the moved shipped code, the suite missed 28 before the new tests and 11 after. For ten of these a second check gives the same result (`send` and the client machine refuse frames of an ended attempt, no pending record exists during startup, `authorized` refuses a second confirm, a later deadline check ends the session). The eleventh was a weak new test; it was corrected and now fails with the fault.
- `npm run typecheck`, `lint`, `format:check` and `build` pass in the clone, and `test-browser.mjs` and `test-history-browser.mjs` pass on the built extension in Chromium.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Shipped extension code changes, so the affected flow runs in a real Chrome with the extension loaded (`.agents/hooked-rules/repo-real-device-testing.md`, issue).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).

## Approach and alternatives

Extract functions into the same file: private methods where they need the state of a class, module functions where they
do not. Moving parts of `engine.ts` into new files was not chosen: the state is private to the class, and it would make
the comparison with the old code harder for no gain in the score.

## Key Decisions

- One pull request for all twenty: pairing, trust and session form one path, one Chrome run covers it, and the tests of the list check exactly this code.
- After each new `await` boundary the code checks again that the state is still the same, or uses only values that teardown has reset. `design.md` lists the places.
- The replies of a handler move from closure variables into one `ReplyLog` object, so that sealing, failing and completing can be separate functions.
- Tests on the list are split too. Their assertions move unchanged, except for the message texts of the removal fixtures, which now come from one helper.

## Work decisions

Design: inline — the approach is extraction inside each file, and the order rules are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks run in order and share the baseline file, so there is no independent split.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — source, tests and a generated list only; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- The baseline lists twenty of the issue's 21 functions: `createDevelopmentProbe.probeHandler.handle` is no longer on it. The baseline file is the current list, as the issue says.
- New tests are added, although the issue asks only for the split.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- The device run uses one phone and Chrome on Windows: the changed code is the same on macOS.
- Apply whole-branch review: 0 critical, 0 high, 3 low. Deferred: the key erasure after a failed confirm seal and the deadline check inside `#upgradeMirror` have no test of their own; `postedTypes` in `revocation-integration.test.ts` can fail at random on a signature byte, also on the base commit.
- Characterization tests replaced the failing-test-first step: they pin behaviour that already exists.
- The whole-branch review ran before the device run, while another task held the phones.
- The device run used the OnePlus 6T only, one Chrome profile and one Windows machine (`device-run.md`).

## Open Questions

None.
