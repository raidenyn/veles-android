# Fixing findings

Fix the findings you accept and note why you reject any critical or high one; the next round judges the fixes and the rejections.

## Fix after the cap

At the cap, when a critical or high finding is open, start the reviewer of the last completed round once more, allowed to edit, as a separate child agent (trusted), to fix the open findings. Start its prompt with the `writer` marker from the [child role marker](../references/child-role.md). Ask it to list the files it changed, and name in its prompt the files it may change: the files the caller allows. Where the caller says so, commit your fixes of the last round first, before the record below is taken.

## The stray-write record

Before its first attempt, and again after each attempt returns, failed ones included, record `git rev-parse HEAD`, the entries of `git status --porcelain -z --untracked-files=all` and the `git hash-object` of each file those entries list (`deleted` for a deleted one), in the session or under `$(git rev-parse --git-dir)`, never in the worktree. A moved HEAD, or a file whose entry or hash changed and that the prompt did not allow, is a stray write, each record being compared with the one taken before the first attempt; gitignored files are not checked.

On a stray write, whatever the decision policy says, retry nothing, undo nothing and do not go on: give the caller's stop record the reason `stray write <files>`. The fix has failed when its call fails or cannot start, and gets the same retry, fallback and listing as a round, keeping its `writer` marker on retry and fallback, under that record: write its listing only after its last comparison. When the fix fails for good with no stray write, stop as on a stray write, with `fix failed (<reason>)` in place of `stray write <files>`. A failed attempt that also changes a disallowed file is a stray write, and the fix is not retried.

Otherwise the caller checks its fix once, then runs the check round. Nothing is undone automatically, and the record stays available to a later session that resumes a cleared stop.
