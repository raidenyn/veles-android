## Design Summary

Fifteen functions of the extension's connector score above the cognitive complexity limit of 15. Split each into
functions of the same file, with no behaviour change, and remove their entries from
`verify/complexity/baseline.tsv`. Before the split, new tests pin branches that move and have no direct test today.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/215, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-android-sharing-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `5a12058`. The scores fall from 76, 49, 36, 35, 34, 34, 31, 30, 27, 23, 23, 23, 21, 19 and 17 to at most 15, no new function scores above 14, `cli.py update` removes all fifteen entries and adds none, and `cli.py check --full` passes.
- The split keeps behaviour: in the clone `npm test` passes with no existing test changed. The new tests pass on the code before the split and after it.
- The old and the new code agree on random input: 1.5 million envelopes through `validateInbound` (code and stage), 6000 event sequences through `ConnectorState`, 60 000 requests with later host messages through `NativeConnectorPort`, and 150 000 snapshots through `buildViewModel`. Each refusal stage and each event outcome occurred.
- `npm run typecheck`, `lint` and `format:check` pass in the clone.
- The built extension works in Chromium: `test-browser.mjs` and `test-history-browser.mjs` pass before and after the split. `test-connector-browser.mjs` fails on both, after the forced discard, because Chromium closes; the split code gets at least as far.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Shipped extension code changes, so the affected flow runs in a real Chrome with the extension loaded (`.agents/hooked-rules/repo-real-device-testing.md`, issue).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).

## Approach and alternatives

Extract functions into the same file: private methods where they need the state of a class, module functions where they
do not. A table of validators per event or request kind was not chosen: it would rewrite the checks instead of moving
them, for no gain in the score.

## Key Decisions

- One pull request for all fifteen functions: they form one data path from the native port to the page, and one Chrome run covers them.
- Checks of an error envelope return the stage of the first contradiction, or null. The order of the checks stays, because the stage is visible in diagnostics.
- In `SessionManager.apply` the send and the authenticated step become async methods. Each adds one microtask before the next effect; the loop checks `isCurrent` again before every effect, and the session's queue still runs one step at a time.
- In `gateNativePort` only synchronous parts are extracted, so the pump keeps its single `await`.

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
Re-check: holds
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- The baseline lists fifteen connector functions today, not the 22 of the issue: earlier work already took seven off. The baseline file is the current list, as the issue says.
- The entries of `src/pairing`, `src/session`, `src/trust` and the extension's tests stay: they belong to #222.
- New tests are added, although the issue asks only for the split.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- The device run uses one phone and Chrome on Windows: the changed code is the same on macOS.
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The branch review found one high finding, a session case without a test; three tests were added and the second round was clean.
- The device run used a OnePlus 6T, not the NE2215, which another task's run held (`device-run.md`).
- Two things seen in the device run are on the base commit too and stay unchanged: `access_denied` after the host process ends, and the scan texts that no page element shows.

## Open Questions

None.
