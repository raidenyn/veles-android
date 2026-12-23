## Why

`openspec/schemas/superspec/` is a hand-edited copy of schema version 5 with no recorded origin, so no improvement of the
maintained fork can be merged into it. veles also keeps its own review gate, closeout and model roster in three rules,
a 689-line page and two specs, which the fork's version 6 now covers. The next step of the migration, the board
conductor, runs changes by the fork's flow and cannot work with this copy.

## What Changes

**The schema copy**
- From: version 5 with six veles edits, no stamp.
- To: the fork's version 6 at commit `cf90565`, unedited, with an install stamp, and a report of what the replace
  dropped in `openspec/superspec-updates/`.
- Reason: later versions arrive by a three-way update.
- Impact: every change planned after the merge follows version 6. No change is in progress on `master`.

**When to decide, ask or stop**
- From: spread over the closeout rule, the review-gate rule and the procedure page.
- To: `openspec/decision-policy.md`, from the fork's template, with veles's rows: failing checks are fixed without
  asking unless the fix goes far beyond the pull request; signing keys, a missing device and unreadable required checks
  stop for the owner; a command inside a comment is never run.
- Impact: work no longer stops after the plan.

**The rules**
- From: `repo-superspec-closeout`, `repo-superspec-review-gate` and `repo-review-models`.
- To: the fork's `superspec-reminder`, which points at the step's instructions and the policy, and one veles rule,
  `repo-ship-flow`, for what this repository needs while a pull request ships: an up-to-date branch, answered and
  resolved threads, the documented required checks and the trigger of the tracked-work steps.
- Impact: no preset question, no hash-bound review records, no stop before apply, and auto-merge.

**The procedure page**
- From: `docs/superspec-workflow.md` holds review, revision binding, escalation, intake, closeout and monitoring.
- To: it holds tracked work only: *Next task*, *tracker.md* and a new *Tracked work in the ship flow*. The last step of
  the migration removes it.

**OpenSpec configuration and skills**
- From: `openspec/config.yaml` points at the review gate and the closeout; the skills are from OpenSpec 2.0.0.
- To: it registers the lifecycle action that starts verify after the last task, and asks for one line per planning
  review; the skills are regenerated with 2.4.2, which call the action and add `openspec` and `openspec-onboard`.
- Impact: contributors need OpenSpec 2.3.0 or newer.

What the owner accepted, with the losses, is in `brainstorm.md`.

## Capabilities

### New Capabilities

- `superspec-workflow`: where the schema copy comes from and that it stays unedited, the decision policy, the reminder,
  veles's shipping rule, the configuration, and the note of each planning review.

### Modified Capabilities

- `superspec-review-gate`: retired; the fork's review rule replaces it.
- `superspec-closeout`: retired; the fork's ship flow replaces it, the tracked-work parts move to
  `superspec-tracker-intake` and the safeguards to `superspec-workflow`.
- `superspec-tracker-intake`: gains the tracked-work steps of the ship flow; the follow-up rule no longer refers to the
  review gate; the archived `tracker.md` holds the pull request.
- `hooked-rule-delivery`: the rules, pointers and moments change; the reminder rule carries the stop predicate; the
  scope `superspec` is allowed for hooked rules.
- `agent-guidance-layout`: the list of workflow rules and the headings of the procedure page change, and
  `openspec/decision-policy.md` gets a code owner.
- `openspec-skills-delivery`: the supported range starts at 2.3.0, 2.4.2 is the verified version, and the schema's origin
  is its stamp.
- `documentation-site`: the wrapper of a new capability is added with the change that archives it, since the closing
  docs review is gone.

## Impact

- **Agent files**: `openspec/schemas/superspec/`, `openspec/decision-policy.md`, `openspec/config.yaml`,
  `openspec/superspec-updates/`, `.agents/hooked-rules/`, `.agents/rules/repo-tracker-intake.md`, `.agents/skills/`,
  `.claude/skills/`, `AGENTS.md`, `.github/CODEOWNERS`, and the list of moved rules in `.agents/harness.json`; its
  `rule-engine` section stays as it is.
- **Checks and tests**: `docs/checks/check_agent_files.py` and its tests, `scripts/hooked-rules.test.mjs`,
  `scripts/tests/test_instruction_files.py`.
- **Docs**: `docs/superspec-workflow.md`, `docs/openspec-workflow.md`, `docs/openspec-skills.md`, `docs/AGENTS.md`,
  `docs/hook-delivered-rules.md`, `docs/github-project-setup.md`, `docs/ci.md`, `CONTRIBUTING.md`, the
  `github-project` skill, and the wrapper pages in `docs/dev/specs/` with their entries in `docs.json`:
  two removed, one added with the archive.
- **Unchanged**: `scripts/project_flow.py`, its workflow and settings; the names of the required checks; the branch
  rules of `master`.
- **Open sessions** keep the old rule texts until they are restarted.
- **Dependencies and product code**: none.
