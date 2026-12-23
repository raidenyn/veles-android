# Merge back details

In one checkout the session checkout is the apply worktree: recheck its [checked tree](../references/checked-tree.md) equals `Checked tree`, else failed step reported as the Gate reports a mismatch; commit a changed `openspec/changes/<change-name>/brainstorm.md` in the apply worktree (`docs(openspec): note finalize calls for <change-name>`), outside the checked tree; there is nothing to merge.

In two, recheck tree and heads: when `git -C <session checkout> merge-base --is-ancestor <worktree branch> HEAD` succeeds and the two `git rev-parse HEAD` values differ, the session checkout is ahead, a failed step before receipt creation reported as the Gate reports a mismatch with both heads and the Gate's recovery; when that ancestor check fails the session checkout is behind or diverged. Then commit a changed `openspec/changes/<change-name>/brainstorm.md` in the apply worktree (`docs(openspec): note finalize calls for <change-name>`), outside the checked tree; run the tests in the apply worktree, then `git merge --ff-only <worktree branch>` in the session checkout, then the tests there; a failing test or refused fast-forward is a failed step.

Done when `finalize.md` exists here or archived, or in one checkout its checked tree equals `Checked tree`, or in two the merge-base check succeeds and the session and apply-worktree heads equal.
