# Apply workspace

1. **Workspace**: Use the Skill tool to invoke **superpowers:using-git-worktrees** to create an isolated git worktree for this change. Overrides:
   - Consent is given.
   - Create it at `.worktrees/<change-name>/` on branch `<change-name>` with `git worktree add`, not a native tool, so path and branch match. A session in its own worktree stays there and creates no second.
   - A failing test baseline goes to the decision policy.
