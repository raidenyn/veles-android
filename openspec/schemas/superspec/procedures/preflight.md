# Apply pre-flight

The session checkout is where the session started and committed the planning files; a user-created feature branch there (e.g., `spec/<change-name>`) is canonical.

0. **Pre-flight — session checkout and change artifacts**:

   a. Before creating a worktree, note the session checkout's path and branch for the receipt (`Session checkout`, `Session branch`), taking the first case that applies:
      - `apply.md` already holds both fields: keep them for the new receipt.
      - None is recorded and the current checkout is under `.worktrees/` on branch `<change-name>`: record the first entry of `git worktree list --porcelain` and its branch, not the current checkout.
      - Otherwise: record the current checkout and its branch.

   b. Run `git status --porcelain openspec/changes/<name>/` to inspect state.

   c. If it lists anything, untracked or modified, follow the [change commit procedure](change-commit.md); if missing, stop and report it.

   d. **Branch checks** on the session checkout: a feature branch (not the integration branch, typically `main` or `master`) is recommended. On the integration branch or a detached HEAD, follow the [branch edge cases procedure](branch-edge-cases.md); stop and report if it cannot be loaded.

1. **Workspace**: follow the [workspace procedure](workspace.md); if that file cannot be loaded, stop and report it.
