---
trigger: always_on
---

The project conductor, a tool outside this repository, runs the tasks of the project board. This rule applies when you do
the work that an issue describes. Preparing or filling a board by its own skill, because the owner asked, is other work.

**Every session, a conductor run too:** an instruction file, skill or configuration file names no project, project number,
issue number, RFC path, field id or board login. Tests and the records of a change may.

- **Conductor run:** when the worktree has the run mark `<git dir>/agent-harness/conductor-run.json`, follow the skill
  `task-run`. The rest of this list is for every other session.
- **Write nothing to a board:** no field, no label, no assignee. Read the issue and follow its links for context.
- **Ask first** when the issue is Ready, In progress or In review on the board (the conductor starts the first and holds
  the others), or when it is Blocked, closed, assigned to someone or has an open blocker. Name what you found.
  When you cannot read the Status, say so with the `gh` command that adds the missing scope, and ask.
- **Pull request:** when it completes the issue, its body has the closing keyword. After the merge make sure that the issue
  is closed, close it if it is not, and name the open issues that it was the last to block: the owner moves them to Ready.
- **Larger work that does not fit:** file an issue here and list it in the pull request, as `docs/project-board.md` says.
  Work that fits the scope is done in the same change. Ask when that is unclear.
- **"Take the next task":** take none. The owner starts a task by setting it to Ready, and can ask in the board's thread to
  start a Ready task first.
