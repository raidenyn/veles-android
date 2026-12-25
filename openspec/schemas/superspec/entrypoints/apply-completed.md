# Apply completed

Question boundary: follow the [question boundary](../rules/question-boundary.md) for the whole step.

Stop check: before anything else in this step, follow the [stop check](../procedures/recovery.md). It runs before any review guard. Then follow the [entry check](../procedures/entry-check.md). If any of these files cannot be loaded, stop and report the missing file.

The OpenSpec `change.apply.completed` lifecycle hook runs this after the last task is ticked; the plain-text closing line of `tasks.md` is the fallback when a consumer has no lifecycle action configured.

Then act only on the first matching state, so re-entry is safe:

1. No `apply.md` receipt: before writing the first receipt, complete any outstanding whole-branch review by the [apply reviews procedure](../procedures/apply.md) and its [whole-branch loop](../procedures/review-branch.md); resume the ledger loop if it was interrupted. Do not write the receipt while a commit after the whole-branch review is unreviewed, except after the cap and except commits of the verify loop after the first receipt. Then write `apply.md` by the [receipt procedure](../procedures/receipt.md) per `templates/apply.md` with `Iteration: 1`, and continue to verify.
2. Receipt exists, but `verify.md` is missing or its `Iteration` differs from `apply.md`: produce `verify.md` by the verify instruction (`openspec instructions verify`) and react by the [convergence procedure](../procedures/convergence.md).
3. Same-iteration `verify.md` Overall Decision is `PASS` or `PASS_WITH_WARNINGS`: rewrite nothing; go to finalize (`openspec instructions finalize`), which follows [ship resume](../procedures/resume.md).
4. Same-iteration `verify.md` Overall Decision is `FAIL`: this continues the convergence already owed for it, not a new pass. Follow convergence, fixing only what the recorded failures still show as unfixed and never repeating a committed fix; write the next receipt exactly once, when every box is ticked with its reference and the fixes are committed. With a `Missing prerequisite:` line, recheck it first and stop with no fix or receipt while it is unavailable; once available, run verify again on the existing receipt. With a `revision pending:` reason, finish the revision and its catch-up review, make the remaining code changes, write the next receipt and verify; when the report holds both, the revision state applies and the existing receipt is not verified again. This path continues without a new whole-branch review; iteration > 5 stops and reports.
