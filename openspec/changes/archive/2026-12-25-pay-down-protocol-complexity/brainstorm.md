## Design Summary

Thirty-seven functions in `protocol/` score above the cognitive complexity limit of 15, up to 225: 29 in the check modules of `protocol/checks/`, two in the Python oracle and six in the tests. Split each into functions of the same file, with no behaviour change, and remove their entries from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/225, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-installer-gate-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `00551f9`. The highest of the 37 now scores 15 (`runResourceTrace`), the highest new function 14, `cli.py update` removes the 37 entries and adds none, and `cli.py check --full` passes after each patch.
- The split keeps behaviour: `node protocol/checks/check.mjs` passes on the base commit and after each patch, with 181 tests, 18 fixtures verified by the oracle, 6 delegated and 0 failed.
- Old and new code agree on altered and random input, with no difference in the final version. Compared were results, refusal stages and texts, exceptions and their messages.
  - `binary.mjs` and `state.mjs`, about 448 000 results: byte strings, layouts, fragment sequences, descriptors, protocol traces and resource traces.
  - `envelope.mjs`, `fixture.mjs`, `crypto.mjs` and `evidence.mjs`, about 635 000 results: base64, requests, events, sequences of bridge host operations, bridge traces, JSON texts, altered fixture trees, negative crypto fixtures, altered reports and altered test suites.
  - `check.mjs` and the test helpers, 26 000 results; `oracle.py`, 1 312 results.
  - About 6 200 directed cases for branches that the random input did not reach. The planning review also ran a discovery cache full of connected devices on both versions, with equal results.
- The comparison found three faults of earlier versions, now corrected: a malformed bridge request that reuses a live id returned timeouts that the old code dropped, and two engine error messages named another expression.
- The comparison did not reach some defensive branches. Those that the split touched were compared by reading. In `binary.mjs`: a reassembled sum that differs from the declared total at completion. In `envelope.mjs`: a base64 character outside the alphabet and an unpadded length after the shape check, a second `hello` with a new id, a request type without a handler, a trace step after `shutdown_complete`, an unknown host event type, and `device_found` for a scan that is both stopped and open. In `state.mjs`: an unknown resource event. In `fixture.mjs`: an unknown value class. In `crypto.mjs`: confirmations equal to the positive run, a peer that accepts the identity element, a record mutation outside its scope or without effect, an altered record that still verifies, an output that the engine does not derive, and a missing report mapping.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- `protocol/docs/veles-v1.md` is the normative authority, and the package stays test-only; Python 3.8 and Node 22 stay supported (`protocol/AGENTS.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none.

## Approach and alternatives

Extract functions into the same file. Moving code to new modules was not chosen: the tests import these modules by path, and a move lowers no score further.

## Key Decisions

- One pull request for all 37 functions, in six commits: binary, state, envelope, loader with evidence and entry script, crypto with the oracle, tests. The tests come last, so that unchanged tests prove the first five.
- Private classes only where the parts share state: `Reassembly`, `ResourceLedger`, `BridgeTraceChecker` and `KeyMapBuilder`. The other splits are plain functions.
- A long chain of cases becomes a table (`FIELD_READERS`, `GUARD_CHECKS`, `EFFECT_HANDLERS`, `REQUEST_HANDLERS`, `CATEGORY_CHECKS`, `NEGATIVE_CHECKS`, `SYNTHETIC_DRIVERS`). Where the order of the chain is visible, the table is an ordered list.
- No test name changes: the evidence inventory and the manifest cite tests by name.
- Two pieces of dead code in `envelope.mjs` go with the split of `traceAccept`: the `completed` set, which was written and never read, and the constant `TRACE_HANDLE_FIELDS`, whose value was looked up and never used.

## Work decisions

Design: inline — the approach is extraction inside each file, and the rules that keep the order are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks share the baseline file and the checks, and the code is already measured.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — test-only checks, tests and a generated list; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- No new test: the existing suites cover the split functions, and old and new code were compared on altered input.
- No device run and no consumer run on a device: no behaviour changes, and no product code imports these files.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- No new failing test was written first: this is a behaviour-preserving split under the existing 181 tests.
- `master` was merged into the branch before the patches were applied; it touched no file of `protocol/`, only the baseline among the files of this change.
- The commits are authored as `Shadow`, the identity of the earlier commits, because no git identity is set on this machine.
- Beyond the plan, the oracle also ran on Python 3.8.20 (18 verified, 0 failed).

## Open Questions

None.
