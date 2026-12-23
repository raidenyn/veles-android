# Convergence loop

- PASS or PASS_WITH_WARNINGS → `finalize`.
- FAIL code-fixable → fix the code in the apply worktree (directly, or as new tasks placed in `tasks.md`), commit, write the next receipt, verify again; do not re-run the whole plan. A failure traced to a ticked task unticks it and removes its evidence reference until it holds again.
- FAIL with a `Missing prerequisite:` line, a `revision pending:` reason or an artifact-level cause (e.g. spec drift) → follow the [convergence exceptions](convergence-exceptions.md).
- FAIL checked tree changed → find and commit or revert what changed it in the apply worktree, write the next receipt, verify again.
- Iteration > 5 → stop the loop and report to the user instead of continuing automatically.

One failed verify consumes one iteration: write the next receipt exactly once, when every box is ticked with its reference and the fixes are committed; never repeat a committed fix.
