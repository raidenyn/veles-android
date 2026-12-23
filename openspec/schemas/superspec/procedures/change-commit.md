# Change commit

If `git status --porcelain openspec/changes/<name>/` listed anything, untracked or modified, stage and commit all of it, and ONLY this change's directory (do NOT use `git add -A`):

```bash
git add openspec/changes/<name>/
git commit -m "docs(openspec): scaffold <name> change

Captures pre-implementation artifacts (brainstorm/proposal/
specs/tasks/plan) so the implementation worktree starts
with the change directory already tracked."
```
