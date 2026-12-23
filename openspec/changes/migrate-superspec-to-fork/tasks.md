## 1. Before the replace

- [x] 1.1 Regenerate the OpenSpec skills with 2.4.2; the agent-file check counts the skill `openspec` as generated, the documented list and the supported range follow (design D6).
- [x] 1.2 Let `check_agent_files.py` accept the scope `superspec` in `.agents/hooked-rules/` only (design D3).

## 2. The migration, in one commit

The planning files are committed before 2.1 and stay untouched until 2.7 made its commit; the ticks of 2.1 to 2.7 follow it.

- [ ] 2.1 Replace the schema folder with the fork's by the migrate blocks (design D1).
- [ ] 2.2 Add `openspec/decision-policy.md` with its code owner, and make `check_agent_files.py` require the owner (design D2, D10).
- [ ] 2.3 Delete the three old rules, add `superspec-reminder` and `repo-ship-flow`, regenerate the pointer block, and make the rule tests, the moved-rule map and its tests follow (design D3, D10).
- [ ] 2.4 Rewrite `openspec/config.yaml`: no review gate, the note rule for five planning files, the lifecycle action (design D6).
- [ ] 2.5 Rewrite `docs/superspec-workflow.md` to the tracker sections, with the resume of an archived change and *Tracked work in the ship flow*; the tracker rule and the `github-project` skill follow (design D5).
- [ ] 2.6 Update the other pages: `docs/openspec-workflow.md`, `docs/hook-delivered-rules.md`, `docs/ci.md` with the pointer in `CONTRIBUTING.md`, `docs/github-project-setup.md`, `docs/AGENTS.md`; remove the two spec wrappers and their navigation entries (design D4, D7).
- [ ] 2.7 Run the setup skill's checks, write its report, and make the migration commit (design D1).

## 3. Acceptance

- [ ] 3.1 One-time checks: the folder equals the fork's, every path its files link to exists, no live file names what was removed (design D9).
- [ ] 3.2 Live sessions on Claude Code and OpenCode in a throwaway clone: reminder, ship rule, the denied `gh pr create`, the turn-end stop, the lifecycle action (design D9).
- [ ] 3.3 All suites and `openspec validate --all` pass.
- [ ] 3.4 Collect in the apply receipt what the pull request must name: the review cap and the model fallback, that nobody reviews `brainstorm.md` on its own, the CI decision narrowed to the checks behind `ci-ok` and `pr-title`, the dropped polling interval, the worktree that stays after finalize, no full version 6 run yet, and the restart of open sessions.

After the last task, with the archive of this change: the wrapper `docs/dev/specs/superspec-workflow.mdx` and its entry in `docs.json` (design D7).
