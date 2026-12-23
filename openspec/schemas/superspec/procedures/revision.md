# Revision

A planning artifact whose review has a result (a `Batched review:` or `Catch-up review:` result, or its own per-artifact review) is revised by these steps, each one edit. Fixes made inside a review's own rounds are not revisions.

1. **Record the obligation.** When `apply.md` exists, first make `verify.md` read, for the receipt's iteration, Overall Decision `FAIL` with the reason `revision pending: <artifacts> (<reason>)`: in a report of that iteration change only the decision and add that line; replace a missing report or one of an older iteration. Then set `Mode: per-artifact` in the Review mode entry, keeping `Source`, and write `Revision: pending <artifacts> (<reason>)` naming every artifact to be revised. When a changed decision, assumption or rule causes it, write this line before, or in the same edit as, the return of the Outcome to `ready`.
2. **Rewrite.** When `apply.md` exists and `verify.md` does not hold that FAIL for the receipt's iteration, establish it first. Rewrite the named artifacts by the writing part of their step instructions only: no step entry, review guard or planning review runs for these rewrites. A resumed session first compares each named artifact with the recorded reason and rewrites those that still need it; old files are never reviewed as if revised.
3. **Review.** Replace the line with `Catch-up review: pending` (replacing an earlier catch-up result line). Under "Decided without you" list `Revision: <artifacts> after <review> (<reason>)`, ending with `, receipt iteration <n>` when `apply.md` exists (`<n>` is the receipt's iteration now), and the `per-artifact` mode. Run the [catch-up review](catch-up.md) over the planning artifacts that exist.

No planning, Batched or catch-up review is dispatched while a `Revision: pending` line exists. Keep a `Batched review:` line.

**Done.** A `revision pending:` FAIL without a `Revision: pending` line restarts at step 1 only when no listing exists for the same artifacts, the same reason and the receipt's current iteration; a listing of an earlier iteration, or without one, does not count. With the listing and a catch-up result line (`owner cleared` included) only the code, the next receipt and verify remain.

**After the first receipt, before `finalize.md`.** A revision, the artifact-level fix of verify convergence included, ends with the remaining code changes, a new receipt iteration and a fresh verify.

**After a task is ticked, before `apply.md`.** The rewrite of `tasks.md` keeps the existing ticks and evidence references. Untick every task whose outcome or evidence the revision affects and remove its reference; add new work as unticked tasks. The same holds for fixes made in the catch-up review's rounds. Apply resumes at the first unticked task, and no receipt is written before every box is ticked again.

**Raising a value** (Design or Planning to `detailed` over an inline or tasks-only artifact) is a revision of that artifact and of those that depend on it, only for each whose review has a result; an artifact with no review result is rewritten under the entry recovery rule for unreviewed artifacts.
