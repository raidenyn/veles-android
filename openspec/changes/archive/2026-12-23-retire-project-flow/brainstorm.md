## Design Summary

The project conductor becomes the only writer of the project board. This repository gives up its own board tool,
`scripts/project_flow.py`, with its workflow, configuration, skill, rule text, tests and docs. It gains what a conductor
run needs here: the conductor's rows in the decision policy and the harness tool `conductor-guards`, which keeps a run
from stopping in the middle of a phase. One short always-on rule and one page say who writes the board and what a session
that a person started may do with an issue.

The board itself is prepared after the merge and stays on hold until its smoke run passed. That work changes no file here.

## Outcome

Outcome: ready
Authority: owner decisions of 2026-12-23, quoted in Key Decisions
Assumptions:
- The conductor needs no task key, order value or workflow of this repository — `project-conductor` 7.1.0, "How an item
  is run": a trusted Ready issue starts by its Status, in the order of the issue number.
- A closed issue still reaches Done — the board's built-in workflow "Item closed" is enabled (read on 2026-12-23).
- `conductor-guards` 0.1.0 installs beside the installed `rule-engine` 0.1.0, and the root `AGENTS.md` stays within its
  40 lines — tried in a scratch clone: `check`, `pointers --check` and the instruction-file lint pass, 40 lines.
- No change on `master` has a `tracker.md` that still needs the old steps — `openspec/changes/` holds only this change.
  One other checkout holds an intake from November 2026 without a plan; the owner decided on 2026-12-23 that its issue is
  released and goes back to Backlog, which happens with the board's preparation.
- Between the merge and the activation nothing starts by itself — the board has no settings block, and the conductor
  acts only on a board whose block names its server.
Constraints: `AGENTS.md` and `.agents/rules/` (no project, issue number or board login in instruction files; no time-based
tests; signing keys untouched), `.agents/harness/` changes only through a tool's own install, a workflow is removed
together with its contract tests and scanner scopes (`ci-pipeline`, "Workflow contract suites move with the workflows").

## Approach and alternatives

- **Chosen: remove the tool in one change, then activate the board.** At no time do two tools write the Status.
- **Rejected: keep `project_flow.py` for sessions started by a person.** It derives every Status from facts and would
  undo the conductor's writes, and the other way round.
- **Rejected: activate first, remove later.** The workflow runs on every issue and pull request event and knows other
  Status names than the conductor needs.

## Key Decisions

- **2026-12-23, owner, on the migration table** ("yes to all"): the tool, its workflow, skill and rule retire when the
  conductor is activated; the conductor is the only writer of the Status, and the owner moves tasks to Ready.
- **2026-12-23, owner, on the list of losses** ("Yes for the rest"). Accepted:
  - nothing moves a task from Backlog to Ready when its blockers close; the owner does it;
  - the label `blocked` no longer sets Blocked, and nothing sets In Review when a pull request becomes ready;
  - wrong statuses are not corrected daily;
  - Ready tasks start by issue number, not by the order field;
  - "take the next task" in an ordinary session is gone;
  - milestones are not copied to pull requests, and follow-up issues get no order value.
- **2026-12-23, owner, on models** ("Models: Opus 5.6 medium for planing and review, Sonet 5.6 for implementation."):
  the board's settings block, outside this repository.

## Work decisions

Design: inline — the decisions above and the specs leave no choice on which two implementers would differ materially
Planning: detailed — the repository has no opt-in for tasks-only plans
Execution: direct — the removals and the texts touch the same specs, tests and docs, so no split has disjoint files

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — each file or text can be corrected without redoing the others
- Reversible: fails — two capabilities and one more requirement are REMOVED
- No staged review required: holds — no Ask or Stop row covers the planned work

## Decided without you

- Review mode: per-artifact, because requirements are removed.
- Reviewer: claude-opus-5-6 at medium effort for all reviews (owner instruction: "But use Opus 5.6 Medium for review", for this series of pull requests).
- Two pages, `docs/superspec-workflow.md` and `docs/github-project-setup.md`, become one, `docs/project-board.md`.
- The rule file gets a new name, `repo-project-board.md`: it no longer describes an intake.
- `conductor-guards` is added with its rule `conductor-run` only. Its second rule, `head-review-ready`, would also hold
  back pull requests of ordinary sessions; nobody asked for that.
- A session started by a person still files larger follow-up work, with its sub-issue and blocked-by links, because the
  owner accepted only the loss of the order value. The issue gets no board fields and no milestone, since the owner
  decides whether it goes on the board.
- Such a session still names an open blocker, an assignee or a closed or blocked state of its issue, and asks.
- The rule binds sessions that do an issue's work. Board work that the owner asks for by its own skill stays allowed;
  the preparation of the board after this merge is such work.
- Such a session still makes sure after the merge that the issue is closed, and names the issues it no longer blocks.
- `docs/project-board.md` is published on the documentation site, as the page it replaces was.
- Two reports of the old tool end without a replacement: milestones without an open issue, and blockers closed as not
  planned. The pull request names them.
- Reviewed: proposal, 2 rounds, clean
- Reviewed: design, 2 rounds, clean
- Reviewed: specs, 2 rounds, clean
- Reviewed: tasks, 2 rounds, clean
- Reviewed: plan, 1 rounds, clean
- The finalize receipt was written after the archive instead of before it; the content is the same.

## Open Questions

None.
