## Design Summary

Six functions of the Android sharing package score above the cognitive complexity limit of 15. Split each into
private functions of the same class, in the same file, with no behaviour change, and remove their entries from
`verify/complexity/baseline.tsv`. Before the split, four tests pin branches that move and have no direct test today.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/214, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" is the precedent for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `bb12b24`. The scores fall from 56, 40, 24, 20, 18 and 16 to at most 12, no new function scores above 10, `cli.py update` removes all six entries and `cli.py check --full` passes.
- The split keeps behaviour: in the same clone all 301 existing sharing unit tests pass unchanged. The four new tests pass on the code before the split and after it (305 in total).
- The split passes the Android style checks: `:app:detekt` and `spotlessCheck` pass in the clone. A first form failed detekt's limit of four returns, so the callback resolution is two functions.
- The names of the overridden callbacks stay, so no baseline entry moves: seen in the `update` result.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- detekt: at most 4 returns, 7 parameters and 140 columns (`android/config/detekt/`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Shipped Android code changes, so the affected flow runs on a real phone (`.agents/hooked-rules/repo-real-device-testing.md`, issue).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`, `android/AGENTS.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).

## Approach and alternatives

Extract private functions into the class that owns the state. Moving the GATT callback logic into new classes was
not chosen: the state it touches (`generations`, `inflight`, `stale`, `pending`) is guarded by one lock in
`SharingGattServer`, so a move would change the lock's boundary for no gain in the score.

## Key Decisions

- One pull request for all six functions: together they are about 200 changed lines, and one device run covers them.
- The outcome of a notification callback becomes a private sealed type, `NotificationOutcome`, in place of four local variables. It is computed under `stateLock` and acted on after the lock is released, as today.
- Debug evidence moves into two helpers. Each caller keeps its `BuildConfig.DEBUG` guard, so release builds still compute no hash.

## Work decisions

Design: inline — the approach is extraction inside one class, and the lock and order rules are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks run in order and share the baseline file, so there is no independent split.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — source, tests and a generated list only; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- `SessionHost.handleStep` scores 24 today, not the 37 in the issue. The baseline file is the current list, as the issue says.
- The two device-test functions of the sharing package that are above the limit stay as they are: they belong to #221.
- Four characterization tests are added, although the issue asks only for the split.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- The device run uses one computer, Chrome on Windows: the split is on the phone side, and both computers use the same GATT flow.

## Open Questions

None.
