## Why

Two tools would write the Status of the project board: the repository's own `project_flow.py`, which derives every Status
from facts on every event, and the project conductor, which claims tasks and runs them. Each would undo the other. The
owner decided that the conductor is the only writer, so the repository's tool must go before the board is activated. The
conductor also needs two things from this repository that are missing today: its rows in the decision policy, and the
guard that keeps a run from stopping in the middle of a phase.

## What Changes

**Who writes the board**
- From: `scripts/project_flow.py`, run by the workflow `project-flow.yml` and by agents through the `github-project` skill.
- To: the project conductor alone; the owner moves tasks to Ready.
- Reason: one writer.
- Impact: the owner accepted the losses: no automatic Ready, Blocked or In Review, no daily repair, start order by issue
  number, no "next task" in an ordinary session, no milestone copy and no order value of follow-ups. Two smaller reports
  of the old tool end with it: milestones without an open issue, and blockers that were closed as not planned.

**Tracked work in a session that a person started**
- From: intake, `tracker.md`, a claim and board steps in the ship flow.
- To: the issue is read for context and closed by the pull request's closing keyword; the session writes nothing to a
  board and asks before it works on an issue that the conductor holds or could start.
- Kept: the session still asks about an issue that is blocked, assigned or closed; larger follow-up work is still filed
  as an issue with its sub-issue and blocked-by links, now without board fields and milestone; after the merge the
  session still makes sure that the issue is closed and names the issues that it no longer blocks, so that the owner can
  move them to Ready.
- Reason: the conductor owns the claim.
- Impact: archived `tracker.md` files stay as history.

**Conductor runs**
- Added: the conductor's preamble and rows in `openspec/decision-policy.md`.
- Added: the harness tool `conductor-guards` with its rule `conductor-run` and its stop `conductor-phase-open`.

**Removed files:** the script, its tests and fixtures, its workflow and configuration, the skill, the tracker-intake rule,
`docs/superspec-workflow.md` and `docs/github-project-setup.md`. One rule, `repo-project-board.md`, and one page,
`docs/project-board.md`, take their place.

## Capabilities

### New Capabilities

- `project-board`: who writes the board, what an ordinary session may do, and what a conductor run finds here.

### Modified Capabilities

- `github-project-automation`: retired as a whole.
- `superspec-tracker-intake`: retired as a whole.
- `superspec-workflow`: the policy drops the row of the old tool and holds the conductor's rows; the ship rule drops
  tracked work.
- `hooked-rule-delivery`: the switched-on rules, stops and pointers include the conductor's; a new requirement for the
  held turn end.
- `agent-guidance-layout`: the third always-on rule and the owned page have new names; the requirement about the old
  procedure page goes.
- `ci-pipeline`: the text no longer names the removed workflow.
- `documentation-site`: the published set names `docs/project-board.md` in place of `docs/superspec-workflow.md`.

## Impact

- **CI:** one workflow fewer, and one more step in `check-tooling.yml` for the copied tool. The removed workflow was never a required check, and the names of the required checks do not change.
- **Tests:** the tests of the removed tool and the contract tests of its workflow go with them; no other test is weakened.
- **Owner, after the merge:** the Actions environment that holds the project token has no user any more and should be
  deleted.
- **Outside this repository, after the merge:** the board's fields, settings, smoke run, webhook and activation.
- **Product code:** none. **Dependencies:** none beyond the copied tool.
