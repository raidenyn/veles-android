## Design Summary

Thirty-three Python functions in `native-bridge/host/scripts/` score above the cognitive complexity limit of 15: 26 in the
acceptance tools (evidence validator, lifecycle driver, phone rig) and seven in their tests. Split each into functions of the
same file, with no behaviour change, and remove their entries from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/217, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-native-host-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `9203678`. The highest of the 33 now scores 14, the highest new function 14, `cli.py update` removes the 33 entries and adds none after each patch, and `cli.py check --full` passes after each patch.
- The split keeps behaviour: the six test suites give the same result before and after each patch, with no assertion changed.
- Old and new code agree on random input, 349 036 cases with no difference in the final version: 22 397 altered run directories through `validate_run`; 104 229 inputs through `check_gradle`, `check_host_workflow`, `_check_document`, `parse_macos_bluetooth`, `diff_snapshots` and `RigConfig`; 222 410 runs of `run_case`, `execute_case`, `observe_pending_cancellation`, `observe_link_release` and the simulated phones, with faults injected and the order of effects compared. `list_regular` accepts the same directory depth. `build_valid_run` writes equal files for all 28 cases. An earlier version of the `execute_case` split was found wrong this way and corrected.
- The other split functions are covered by the existing tests only: `emit_anchor`, `walk_checkout`, `verify_anchor`, `bind_phones`, `send_boundary_sizes`, `check_vendor_manifest`, `check_vendored_patch` and the two command-line `main` functions.
- Two tests of `test_evidence.py` fail on the base commit too: `test_real_repo_anchor_is_computable_and_sees_untracked_evaluator_files` and `test_unsupported_host_platform_writes_blocked_record_that_validates_as_blocked`. The evaluator refuses a source tree with a symlink, and the repository tracks `.claude/rules` as one.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`). No script may gain a signing or key-store command; `test_driver.py` checks the sources.
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none and touches nothing that ships.

## Approach and alternatives

Extract functions into the same file. Moving code to new modules was not chosen: the evaluator files are hashed by name in
the evidence, `validate-evidence.py` is executed from its own bytes and must stay one file, and a move lowers no score further.

## Key Decisions

- One pull request for all 33 functions, in four commits by part: validator, driver, phone rig, tests.
- `execute_case` gets a private class `_Assembly` that owns the work directory and the run lock, because both must be given back from every exit. The other splits are plain functions or methods.
- A split check returns its findings, or adds them, in the old order: the order is visible in the validator's output.
- The simulated phones answer a page expression through a chain of small models, asked in the old order.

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
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds (apply)
- Specs skipped (`skip_specs: true`): no requirement changes.
- The two tests that fail on the base commit stay as they are and are listed in the pull request: a fix changes what the evaluator accepts, which this issue excludes. Until it is fixed, no physical acceptance run can compute its source anchor.
- No Chrome or phone run: nothing that ships changes, and an acceptance case cannot run while the anchor fails. In its place the tools run on the MacBook, where macOS file handling and the real Bluetooth probe differ from Linux.
- No new test: the existing suites cover the split functions, and old and new code were compared on random input.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.

## Open Questions

None.
