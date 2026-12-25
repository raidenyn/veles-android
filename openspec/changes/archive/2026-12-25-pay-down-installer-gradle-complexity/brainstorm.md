## Design Summary

`registerInstallerProducer` in the root `build.gradle.kts` scores 77 on cognitive complexity, with a limit of 15. It registers
all tasks of one installer producer in one function of about 460 lines. Move its body into a class, `InstallerProducer`, whose shared
values are fields and whose task registrations are functions of their own. Nothing that a task does changes. Remove the entry
from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/228, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-native-bridge-packaging-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions, all tested in a scratch clone at `bff21e0`:
- A class in the build script may use the script's values and `tasks`: Gradle 9.5.0 compiles it, and `./gradlew bridgeInstallerDebug --dry-run` passes.
- Every function scores 10 or less after the split. `cli.py update` removes the entry and adds none, and `cli.py check --full` passes.
- The split keeps behaviour: `patches/compare-graph.sh` compares all 67 producer tasks of the old and the new build file on a simulated Windows, macOS and unsupported system, and finds them equal: type, group, description, dependencies, order, inputs, outputs, up-to-date rule, copied files, and the command line, environment and files after each task's own actions ran, and the warnings of the symbol task.
- The comparison notices faults: a lost `mustRunAfter`, a lost dependency, a wrong symbol directory and a lost environment removal, put in together, were each reported, and so was a lost warning. It fails when a simulated tool did not start.
- `native-bridge/installer/scripts/test_build_contract.py` reads the text of the build file and wants the PDB and dSYM code inside the block of the symbol task. That task alone would score above 15, so the test must follow the split. With the edit of `patches/1-split.patch` all 64 tests pass.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- The producers run on Windows and macOS only; a native step that did not run is reported as NOT RUN, never as a pass (`native-bridge/installer/AGENTS.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none, so the rule exempts it.

## Approach and alternatives

A class in the same file. Top-level functions were not chosen: each would take up to ten shared values as parameters. A script
plugin or `buildSrc` was not chosen: the contract tests read the producers from this file, and a move lowers no score.

## Key Decisions

- Task bodies keep their text; only the declaration around each one changes. The contract test and a reviewer can still find every line.
- The tasks are registered by functions, not by field initializers: the check gives code outside a function no score, so initializers would hide the complexity instead of lowering it.
- The engine arguments that occur twice stay twice. Merging them is not a split, and the contract test counts them.
- The contract test gets stricter, not weaker: it also requires that the symbol task runs both steps, with a mutation for each.

## Work decisions

Design: inline — one approach, and the rules that keep the behaviour are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — one split and its proof, so there is nothing to run in parallel.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — one build file, one test file and a generated list; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds
Batched review: 2 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- The issue has no task file and no Start section; its Goal, Constraints and Acceptance are the scope.
- `test_build_contract.py` is edited: one check follows the code that moved, and one anchor has a new indentation.
- No real installer build on Windows or macOS: the comparison simulates both systems and does not run cargo, Swift or NSIS. The labels `build-windows-installer` and `build-macos-installer` on the pull request start real debug builds after the owner's approval.
- The gitleaks hook was missing; it was installed with `./gradlew installGitleaks`, and the planning commit was scanned.
- The prototype's result and the comparison are kept in `patches/`, so that the implementation applies what was measured.
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- `origin/master` (#251) was merged into the branch before the first edit: it removes baseline lines next to the one this change removes.
- Apply, whole-branch review: 1 round, 0 critical, 0 high, 1 low (head `c1d2263`). The low finding is deferred: the class comment does not warn that a member of a task block wins over a field; `design.md` records the rule.

## Open Questions

None.
