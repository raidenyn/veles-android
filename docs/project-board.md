# The project board

The tasks of this project are GitHub issues on a project board. The project conductor, a tool that lives outside this
repository, takes them from the board and runs them. This page says how the owner uses it and what every other agent
session does with an issue. The short form for agents is the rule `.agents/rules/repo-project-board.md`.

How the conductor works belongs to its skills in
[agentic-development-skills](https://github.com/raidenyn/agentic-development-skills): `project-conductor` prepares a
board and answers questions about it, and `task-run` is the way of working inside a task's thread. This page repeats no
procedure of theirs.

## Who writes the board

- **The conductor** claims a task, sets it to In progress, and keeps the run fields.
- **The board's own workflow** sets Done when the issue is closed.
- **The owner** moves a task to Ready, and everything else that no run holds.
- **Nothing in this repository** writes a board or holds a token for one: no script, workflow, skill or rule.

Some moves have no automation, so the owner makes them: a task whose blockers closed stays in Backlog until it is set to
Ready, and In review and Blocked are set by hand.

## Start a task

Set it to Ready. The conductor opens a thread for it when a slot is free, no open issue blocks it and nobody has taken
it. The issue's author and everyone who edited its text must be the agent's account or the owner of the repository;
another issue stays in Ready and does not start.

Ready tasks start in the order of their issue numbers. In the board's thread you can ask to start a Ready task first;
that does not start a task that is not Ready. Ask there for the status when a Ready task does not start.

## A session you start yourself

A session that you start by naming an issue is not a run of the conductor. It reads the issue and its links, does the
work, and its pull request closes the issue. It never writes to the board. It asks before it starts when:

- the issue is Ready, In progress or In review: the conductor starts the first and holds the others;
- the issue is Blocked, closed, assigned to someone, or has an open blocker.

After the merge it makes sure that the issue is closed, and names the open issues that waited only for this one, so that
you can set them to Ready. Asked for "the next task", it takes none and says how a task is started.

Preparing or filling a board, for example with `project-conductor` or `task-publishing`, is different work. A session
does it when you ask for it, by the skill's own rules.

## Follow-up issues

Work that fits the scope is done in the same change. Larger work becomes an issue of this repository, listed in the pull
request:

- the body names the pull request, the change folder and the place where the work was found;
- it is a sub-issue of the current issue, when there is one;
- it has a blocked-by link to each issue that it must wait for, and never to its parent;
- the session puts it on no board and sets no Status and no milestone. A board can be set to add sub-issues by itself;
  such an item waits without a run until the owner sets it to Ready.

`gh issue create --parent <n> --blocked-by <n>` sets both links.

## What a conductor run finds here

- The rows that start "In a conductor run" in `openspec/decision-policy.md`. They apply only when the worktree has the
  run mark `<git dir>/agent-harness/conductor-run.json`.
- The rule `conductor-run` of the harness tool `conductor-guards`, which holds a turn end while the phase is still open
  ([hook-delivered rules](hook-delivered-rules.md#the-conductor-run)).

## Take a task back

Stop the agent in the task's own thread. Then move the item out of In progress and In review, which also frees its slot.
To go on by hand in the same worktree, first delete the run mark; with it every session there counts as the run.

## Hold the board

Set `conductor: held` in the settings block of the board's readme. The conductor then starts and changes nothing on this
board. A task thread that already works is not stopped by this; stop it in its thread.

Keep the old value: putting it back starts the conductor again, and so does a new onboarding with `project-conductor`.
