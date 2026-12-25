# Escape hatch

Step 2 finding no worktree, step 3 a detached HEAD, or an escape receipt in place with Outcome `merge-locally`, `kept-as-is` or `discarded` (the second locate row, or the first once archived) takes this escape hatch; an escaped `pr-created` receipt resumes like a normal-flow receipt.

In the checkout holding `apply.md`, run `superpowers:finishing-a-development-branch`. The policy picks its option and answers its questions; the base branch is the integration branch. Every option keeps worktrees and branches: skip its cleanup and branch deletion. Then:

- **Push and create a PR**: create it with `--draft`, or convert it at once with `gh pr ready <n> --undo`. On a detached HEAD first `git switch -c <pushed branch>`. That branch and its checkout stand in for the feature branch and the session checkout: write the receipt (step 5 with Outcome `pr-created`, the PR URL and that checkout as Worktree) in that checkout, archive (step 6), then steps 7 to 11.
- **Merge locally** updates the integration branch, so take it only on the owner's answer: receipt (Outcome `merge-locally`, Branch the integration branch, PR URL `N/A`, Orientation `N/A (no PR)`) and archive (step 6) on that branch, then stop.
- **Keep as-is, or discard on the owner's request**: receipt only (Outcome `kept-as-is` or `discarded`, PR URL `N/A`, Orientation `N/A (no PR)`), then stop.

Entered again with its receipt in place, do not run the skill again; the Receipt term applies:

- `merge-locally`: run only step 6, in the checkout holding the receipt, on the integration branch, then stop. Never run step 3 or open a PR.
- `pr-created`: resume at the first step not done, like a normal-flow receipt (steps 2 to 5 are done).
- `kept-as-is` or `discarded`: ended; report and stop.
