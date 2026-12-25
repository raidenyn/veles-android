## Design Summary

Three functions of the Native Messaging packaging scaffold score above the cognitive complexity limit of 15: `createTar`
(33), which writes the macOS archive, the test-only reader `readTar` (17), and one test of the archive's fixed metadata (16).
Split each into functions of the same file, with no behaviour change, and remove their entries from
`verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/224, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-native-host-script-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions, all tested in a scratch clone at `fb80cc0`:
- Every function reaches 15 or less by extraction alone: `readTar` scores 11 after the split and every other split or new function less than 11. `cli.py update` removes the three entries and adds none, and `cli.py check --full` passes.
- The split keeps behaviour: all 90 tests of `native-bridge` pass; lint, type check and format check pass.
- Old and new code agree on 20 000 generated entry lists (`patches/compare-tar.mjs`): 7695 archives are byte-identical, 12 305 refusals have the same error text, and 15 390 intact or damaged archives are read to equal entries. A changed bound in `createTar` and a lost reset in `readTar` were both reported by the comparison.
- The whole script writes byte-identical output for one fixture bundle with a symlink, an empty directory, an empty file, a file of exactly two blocks and a long path (`patches/compare-package.sh`).
- The split test still guards the metadata: a wrong uid, gid, uname, gname, devmajor or devminor each fails it with the message of that field.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none, so the rule exempts it.
- Node 22 or later and npm; no dependency is added (`native-bridge/AGENTS.md`).

## Approach and alternatives

Extract functions into the file that holds the code today. A separate tar module was not chosen: `createTar` has one caller,
and a move lowers no score further.

## Key Decisions

- One pull request for all three functions, in two commits: the script, then the tests.
- The test keeps its own reading of the raw header and does not use `readTar`'s helpers, so that a fault in the reader cannot hide a fault in the archive.
- `readZip` (12) is within the limit and stays as it is.

## Work decisions

Design: inline — the approach is extraction inside each file, and the rules that keep the behaviour are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — two small tasks share the baseline file, so there is nothing to run in parallel.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — one script, two test files and a generated list; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 1 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: 1 round, 0 critical, 0 high, 0 low (head `15612af`).
- The gitleaks hook was missing at the start of apply; it was installed with `./gradlew installGitleaks` and the later commits were scanned.
- Specs skipped (`skip_specs: true`): no requirement changes.
- No device or Chrome run: the packaged bytes are proved equal, so nothing that a device could show changes.
- No new test: the existing suite covers the split functions, and old and new code were compared on generated input.
- The prototype's result and the two comparison scripts are kept in `patches/`, so that the implementation applies what was measured.

## Open Questions

None.
