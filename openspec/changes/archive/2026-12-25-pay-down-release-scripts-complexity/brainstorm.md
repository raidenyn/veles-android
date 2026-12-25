## Design Summary

Twenty-nine functions in `scripts/` score above the cognitive complexity limit of 15, up to 113: 18 in `verify.py`, ten in five other Python scripts and one in `check-mac-comparisons.mjs`. Split each into functions of the same file, with no behaviour change, and remove their entries from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/227, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-protocol-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `f7345e0`. The highest of the 29 now scores 13 (`_load_related`), the highest new function 14 (`parseArguments`), `cli.py update` removes the 29 entries and adds none, and `cli.py check --full` passes after each patch.
- The split keeps behaviour: the 468 tests of `scripts/tests` pass on the base commit and after each patch, and on Python 3.8 with all patches. The 11 tests of the MAC comparison guard pass before and after.
- Old and new code agree on random and altered input, with no difference. Compared were results, exceptions and their messages, printed text, written files, and the order of the calls to git, git-cliff, the GitHub API, the runner and the process signals.
  - The five small Python scripts and the guard, about 76 000 results: `parse_map`, `_validate_run`, `find_bases` with altered API pages and budgets, `make_plan`, `ready`, and the command lines of `components.py`, `release_plan.py`, `release_assets.py` and the guard.
  - `verify.py`, about 656 000 results: table loading, report rendering, the runner, tool candidates and config validation, and digests with plans and lookups. Of these, 5 325 are whole gate runs of one to three runs each, with failing, slow and timed-out steps, deadlines, changed outputs, remembered passes, a held lock and orphaned groups.
  - Nine directed cases for branches that the random input did not reach.
- The comparison can find a fault: with five faults put into the new `verify.py`, each of the four comparisons run on it reported differences.
- `verify.py --list --branch` prints the same plan for this repository with old and new code.
- The comparison did not reach a few unchanged lines, which were compared by reading: in `last_green.py` a page that is a list where an object is expected, in `release_assets.py` the success messages of `verify-carry` and `verify-draft`, which the tests cover, and in `verify.py` a second generated requirement of a producer that `entry_digest` already took.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- The scripts use the standard library only and run on Python 3.8 (their module comments; `scripts/tests/test_verify_py38.py`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none.

## Approach and alternatives

Extract functions into the same file. Moving code of `verify.py` to new modules was not chosen: the tests, the verify gate and the workflows use the scripts by path, and a move lowers no score further.

## Key Decisions

- One pull request for all 29 functions, in four commits: the component map, evidence and guard; the release scripts; the table and the plan of `verify.py`; the gate run of `verify.py`.
- Private classes only where the parts share state: `_EvidenceSearch` in `last_green.py`, `_GateRun` and `_NodeRun` in `verify.py`. The other splits are plain functions or methods.
- No test changes: unchanged tests prove every patch.
- `_record_step` in `verify.py` becomes `_record_outcome`, which also serves the places that built the same record inline. `_list_mode` uses the new `_plan_in_environment`, which holds the lines that it shared with `run_gate`.

## Work decisions

Design: inline — the approach is extraction inside each file, and the rules that keep the order are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks share the baseline file and the checks, and the code is already measured.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — scripts and a generated list only; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- No new test: the existing suites cover the split functions, and old and new code were compared on altered input.
- No device run: no behaviour changes, and no product code imports these scripts.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The commits are authored as `Shadow`, the identity of the earlier commits, because no git identity is set on this machine.
- The merge of `master` conflicted in `verify/complexity/baseline.tsv`, where both sides removed entries; resolved by running `cli.py update`.

## Open Questions

None.
