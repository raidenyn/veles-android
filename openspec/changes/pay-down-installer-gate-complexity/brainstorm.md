## Design Summary

Forty Python functions in `native-bridge/installer/scripts/` score above the cognitive complexity limit of 15: 19 in
`correspondence.py`, 17 in `release_gate.py` and four in their tests. Split each into functions of the same file, with no
behaviour change, and remove their entries from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/219, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-native-host-script-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `89c6587`. The highest of the 40 now scores 14, the highest new function 14, `cli.py update` removes the 40 entries and adds none, and `cli.py check --full` passes after each patch.
- The split keeps behaviour: the 14 script suites pass before and after. The suites of the two scripts were also run after each patch.
- Old and new code agree on random input, with no difference in the final version. Compared were results, exceptions and their texts, the order of findings, the native commands and the files left behind.
  - `correspondence.py`, 400 663 results: altered PE files, thin and fat Mach-O files, code signatures, certificate tables, property lists, DER entitlements, load commands and directory trees.
  - `release_gate.py`, 267 590 results: `signer_policy`, `credential_format_errors`, `_signature_errors`, `check_stage_inputs`, `run_stage`, `assemble`, `verify_unsigned_inputs`, `package_debug`, `validate` and `main`, with altered inputs and environments, failing commands, altered tool output and exceptions from the runner. Developer ID and self-signed modes were both covered.
  - `run_blocks`, 200 000 random texts and every job of the release workflow.
- The comparison found one fault of an earlier version, now corrected: `check_stage_inputs` read the descriptor file before it looked up the stage.
- The comparison did not reach a few changed lines, which were compared by reading: a truncated certificate header, a load command without a shape rule, a CodeDirectory length that differs from its blob, a `__LINKEDIT` size that does not end at the signature; and in the gate an input tree that cannot be listed, a report or BLOCKED marker that cannot be written, entitlements that cannot be parsed, and two internal errors of the debug package.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- Native steps that did not run are reported as NOT RUN, never as passes (`native-bridge/installer/AGENTS.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none.

## Approach and alternatives

Extract functions into the same file. Moving code to new modules was not chosen: the workflows and the gate call both scripts
by path, the comparator runs as one file, and a move lowers no score further.

## Key Decisions

- One pull request for all 40 functions, in four commits: the comparator, the gate's stages, the gate's validation, the tests.
- Private classes only where the parts share state: `_PlistWalk`, `_CodeDirectory`, `_SliceComparison` and `_TreeComparison`. The other splits are plain functions or methods.
- A split check returns its findings, or adds them, in the old order: the order is visible in the output of both scripts.

## Work decisions

Design: inline — the approach is extraction inside each file, and the rules that keep the order are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks share the baseline file and the checks, and the code is already measured.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — scripts, tests and a generated list only; a revert restores everything.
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
- Two tests are split by subject, because their scores come from several subjects in one body. The assertions stay; `test_release_gate.py` goes from 118 to 121 tests.
- No new test: the existing suites cover the split functions, and old and new code were compared on random input.
- No device run is required, since behaviour does not change. The comparator still runs against signatures that the MacBook's `codesign` and Apple made: on the MacBook when it has Python 3.12 or later, else on Linux with the signed files copied back. What did not run is listed as NOT RUN.
- No signing, notarization or release run: they belong to the owner's release workflow. The pull request lists them as NOT RUN. The labels that build debug installers on a pull request stay the owner's choice, since that run waits for the owner's approval.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.

## Open Questions

None.
