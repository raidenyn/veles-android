## Design Summary

Thirty-one Python functions in `native-bridge/installer/scripts/` score above the cognitive complexity limit of 15, up to 247: 25 in six modules and six in four test files. Split each into functions of the same file, with no behaviour change, and remove their entries from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/220, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived changes `2026-12-25-pay-down-installer-complexity` and `2026-12-25-pay-down-native-host-script-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- The issue's list is current: its 31 entries are the entries of these files in the baseline at `d5a1623`.
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `d5a1623`. The highest of the 31 now scores 15, the highest new function 13. `cli.py update` removes the 31 entries and adds none, and `cli.py check --full` passes after each patch.
- The split keeps behaviour: the 14 script suites, 580 tests, pass before the change and after each patch.
- Old and new code agree on random and directed input: 929 287 results with no difference. Compared were results, exceptions with their texts, codes and causes, the order of findings, and output. Many inputs lead to the same result, so the number of different results is much lower.
  - `evidence.py` 60 036, `release_config.py` 156 890, `development.py` 18 000, `assemble_unsigned.py` 46 009, `nsis_model.py` 24 002
  - `package_inputs.py` 180 334: directory trees, zip and tar archives, with altered headers, short reads, files that change while they are read, and small limits
  - tests: the three checkers of `test_build_contract.py` 15 000 with altered build files and workflows, `Bundle.attempt` 9 000, the two comment strippers 420 016
- The comparison reached every changed line. Eight messages of the contract checkers needed one directed input each, outside the count above; both versions gave the same findings.
- The comparison can see a fault: of 19 faults planted in the new code it found 18. The other one, a copy of length zero in `nsis_model.py`, gives the same result either way. Two faults were found only after the input was extended, and the extended input showed no difference either.
- Eleven command lines of `evidence.py` and `assemble_unsigned.py` print the same and exit with the same code.
- No digest pins these files: the recipe digest of the release gate covers none of them.
- The open pull request #242 changes the other scripts of this folder. It shares only `verify/complexity/baseline.tsv` with this change.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Signing keys are never regenerated, replaced or committed (`.agents/rules/repo-signing-keys.md`).
- Native steps that did not run are reported as NOT RUN, never as passes (`native-bridge/installer/AGENTS.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none.

## Approach and alternatives

Extract functions into the same file. New modules were not chosen: the scripts are called by path and import each other by file name, and a move lowers no score further.

## Key Decisions

- One pull request for all 31 functions, in four commits: evidence and tool lock, package inputs, assembler with the development wrapper and the NSIS model, tests.
- A private class only where the parts share state: `_TreeWalk`, for the limits that count over a whole tree.
- `Machine.run` looks an instruction up in a table instead of a chain of 14 comparisons. `SUPPORTED` stays the list of what is accepted.
- The three checkers of `test_build_contract.py` become lists of small checks. Each returns its findings, and they are joined in the old order.

## Work decisions

Design: inline — the approach is extraction inside each file, and the rules that keep the behaviour equal are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks share the baseline file and the checks, and the code is already measured.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — scripts, tests and a generated list only; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds (apply)
Batched review: 1 round, clean

## Decided without you

- Review mode: batch (criteria).
- Batched review: 1 round, clean.
- Re-check: holds (apply).
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- No new test: the existing suites cover the split functions, and old and new code were compared on random input.
- No device run, since behaviour does not change. The Windows and macOS installer builds, signing and notarization are listed as NOT RUN in the pull request.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- The loop over the other workflows, with its three search patterns, moved into `_other_workflow_errors(workflows)`: the tooling suite (`verify/test/workflow-contracts.test.mjs`) reads the patterns from that loop, which the first split broke.

## Open Questions

None.
