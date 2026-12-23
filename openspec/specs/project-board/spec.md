# project-board Specification

## Purpose

This capability defines who writes the project board of this repository and what a session does with an issue. The project conductor, which lives outside this repository, claims tasks, runs them and writes the board. This repository holds only what a conductor run needs here and a rule that keeps every other session away from the board.

## Requirements

### Requirement: The conductor is the only writer of the board
The project conductor SHALL be the only automation that claims tasks and sets their Status when it takes them. The
owner moves a task to Ready. In an ordinary session, skills from outside this repository write to the board only when the
owner asks for that work: `project-conductor` to prepare a board, `task-publishing` and the breakdown skills to fill it.
Inside a conductor run, `task-run` and the skills of an item run write what their own procedures name. No script, workflow, skill or rule of this repository MUST write a project board, and none MUST hold a
token for one.

No committed instruction file, skill or configuration file SHALL name a concrete project, project number, issue number,
field identifier or board login. Tests, and records of past changes and decisions, are not instruction files.

#### Scenario: Old tool gone
- **WHEN** the files outside `openspec/` are searched for `project_flow`, `project-flow`, `github-project`, `PROJECT_URL` and `PROJECT_TOKEN`
- **THEN** none is found

#### Scenario: Merge of a pull request
- **WHEN** a pull request of an ordinary session is opened, marked ready or merged
- **THEN** nothing in this repository writes a board

### Requirement: A session outside the conductor leaves the board alone
`.agents/rules/repo-project-board.md` SHALL be always on and SHALL tell a session how to act when it does the work that an
issue describes. Preparing or filling a board by its own skill, because the owner asked for it, is not such work.

- **A conductor run**, a session whose worktree has the run mark `<git dir>/agent-harness/conductor-run.json`, follows
  the skill `task-run`.
- **Every other session** writes no board field, label or assignee. It reads the named issue and follows its links for
  context.
- **Before it works on an issue** it reads the issue's state, and says so and asks the owner when the issue is Ready, In
  progress or In review on the board, because the conductor starts the first and holds the others, or when it is Blocked,
  closed, assigned to someone or has an open blocker, which it names.
- **A pull request that completes the issue** carries its closing keyword.
- **After the merge** the session makes sure that the issue is closed, closes it when the keyword did not work, and names
  the open issues that it was the last to block, because the owner moves them to Ready.
- **Larger work that does not fit** is filed as an issue of this repository and listed in the pull request. The issue
  names the pull request, the change and the place where the work was found, is a sub-issue of the current issue when
  there is one, and has a blocked-by link to each issue it must wait for. The session puts it on no board and gives it
  no milestone. Work that fits the scope is done in the same change; when the size or scope is unclear, the session asks.
- **A request to take the next task** is answered with how a task is started: the owner sets it to Ready, and can ask in
  the board's thread to start a Ready task first.

#### Scenario: Issue named by the owner
- **WHEN** the owner names an open, unassigned issue without an open blocker that is in the Backlog or on no board
- **THEN** the session reads it, works, writes nothing to a board, and its pull request closes the issue

#### Scenario: Issue held by the conductor
- **WHEN** the named issue is In progress on the board
- **THEN** the session says so and asks before it starts

#### Scenario: Issue not free
- **WHEN** the named issue has an open blocker, an assignee, the Status Blocked or is closed
- **THEN** the session names that fact and asks before it starts

#### Scenario: Board work requested
- **WHEN** the owner asks a session without the run mark to onboard a board or to publish tasks
- **THEN** the session follows the skill for that work, and this rule does not forbid its writes

#### Scenario: Follow-up found
- **WHEN** an ordinary session finds work that needs its own design
- **THEN** it files an issue with its links, lists it in the pull request and writes nothing to a board

#### Scenario: Blocked task becomes free
- **WHEN** the merge closed the last open blocker of another issue
- **THEN** the session names that issue to the owner and moves nothing

#### Scenario: Next task requested
- **WHEN** the owner says "take the next task" in an ordinary session
- **THEN** the session picks and claims nothing, and says how the conductor starts a task

#### Scenario: Conductor run
- **WHEN** the worktree has the run mark
- **THEN** the session follows `task-run` and the policy rows of a conductor run

### Requirement: The policy holds the conductor's rows
`openspec/decision-policy.md` SHALL hold the preamble and the rows that the skill `project-conductor` ships for a
conductor run, word for word: the preamble above the table, the rows before "No row fits". They apply only in a
conductor run.

#### Scenario: Rows compared
- **WHEN** the board's onboarding compares the policy with the skill's rows
- **THEN** it finds no missing, reworded or own row

#### Scenario: Ordinary session
- **WHEN** a session without the run mark meets a situation of these rows
- **THEN** the other rows decide

### Requirement: One page explains the board
`docs/project-board.md` SHALL say, without naming a concrete project: who writes the board, how the owner starts a task,
what an ordinary session does with an issue, what this repository holds for a conductor run, how the owner takes a task
back from the conductor, and how the board is put on hold. It MUST link the skills for everything the conductor owns and
MUST NOT repeat their procedures. It is in the documentation navigation and has an owner in `.github/CODEOWNERS`.

#### Scenario: Task taken back
- **WHEN** the owner looks up how to stop the conductor from working on a task
- **THEN** the page says to stop it in the task's thread, and to move the item out of In progress and In review
