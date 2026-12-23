# Existing draft pull request

Reached when the feature branch already has an open PR, or `gh pr create` reports "already exists" (reuse that PR). The draft procedure has already handled any ready-PR `gh pr ready <n> --undo` before push and written the body file.

When an open PR exists, update it with `gh pr edit <n> --body-file <file>`, adding `--title <Conventional Commits title from proposal.md>` only when its current title is not Conventional Commits, keeping a valid existing title. Then apply the draft procedure's archive record, commit, push and done condition.
