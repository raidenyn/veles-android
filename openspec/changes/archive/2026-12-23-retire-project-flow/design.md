## Context

`brainstorm.md` holds the owner's decisions, the accepted losses and the checked assumptions. This file adds only what
an implementer needs beside them and the specs.

## Goals / Non-Goals

**Goals:** the repository has no code, rule or text that writes a project board, and a conductor run finds its policy
rows and its guard here.

**Non-Goals:** the board's fields, settings, hooks and activation; an update of the harness tools that are already
installed; the rule `head-review-ready`; the owner's cleanup of the Actions environment.

## Decisions

- **D1 One removal.** The tool, its workflow, its contract tests, its scanner scopes and its component entries go in one
  commit, as `ci-pipeline` asks. A test goes only when the thing it tests is gone. Tests about other files keep every
  assertion; where one lists the removed files among others, only those names leave the list.
- **D2 The conductor's rows are copied.** The preamble goes above the table of `openspec/decision-policy.md` and the
  nine rows go before "No row fits", word for word (the preamble as plain text, without the quote marks) from `project-conductor` 7.1.0, because the onboarding compares them
  as whole rows. The row about `scripts/project_flow.py` leaves.
- **D3 The guard comes from the installed release.** `conductor-guards` 0.1.0 is installed with its own `install` from
  release v5.0.1, the release of the other copies. `rule-engine.rules` gains `conductor-run` and `rule-engine.stops`
  gains `conductor-phase-open`.
- **D4 One rule, one page.** `.agents/rules/repo-project-board.md` replaces the intake rule in the always-on list.
  `docs/project-board.md` replaces the two pages in the navigation, in `CODEOWNERS` and in the agent-file check.
- **D5 Two retired capabilities.** Every requirement of `github-project-automation` and `superspec-tracker-intake` is
  removed; `.openspec.yaml` declares it. Their pages under `docs/dev/specs/` and the `docs.json` entries follow the
  specs, so they go at the archive, where the page and entry of `project-board` come in. Until then the search for old
  names leaves out those pages and entries; it runs again without exceptions after the archive.
- **D6 Run mark.** The rule names the mark `<git dir>/agent-harness/conductor-run.json`, the same file the policy's
  preamble and the guard use, so a session can tell which kind it is.

## Risks / Trade-offs

- [The board stands still between the merge and the activation] → intended; the owner can still move items by hand.
- [A later version of the conductor changes its rows] → the onboarding reports missing rows and offers a pull request.
- [The guard holds an ordinary session] → it acts only where the run mark exists; a live session without one is part of
  the acceptance.
- [Open sessions keep the old hooks and rule texts] → the pull request asks for a restart.

## Migration Plan

Merge, then prepare the board on hold, run its smoke run, register the webhook and activate. To go back: hold the board
in its settings, revert this change, and set the names of the Status options in the restored configuration to those on
the board, because the preparation renames `In Progress` to `In progress` and the old tool compares exactly. The Actions
environment must still exist for that, so the owner deletes it only after the first task went through. The preparation
deletes no field or option.
