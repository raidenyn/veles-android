# Migrate Superspec to the Fork: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace veles's edited copy of the superspec schema with the maintained fork, and leave only what `master` and
tracked work need in veles's own files.

**Architecture:** The schema folder becomes the fork's commit plus a stamp, placed by the blocks of the skill
`superspec-setup`. A policy file, one reminder and one ship rule replace three hooked rules and most of the procedure
page. Two commits prepare it; one revertible commit makes the switch.

**Tech Stack:** OpenSpec 2.4.2, Python 3.8+ standard library with `unittest`, Node 24+ with `node --test`, bash.

**Spec:** `design.md` and `specs/` in this directory. Task numbers match `tasks.md`.

## Global Constraints

- Fork: `raidenyn/superspec`, commit `cf90565c9e1fc5b56860b1d32f3b600e052a52e9`, schema version 6. A newer `main` is
  taken only as design D1 allows.
- `SETUP` below is `~/.claude/skills/superspec-setup`. `BLOCK name` means: extract the block that starts with
  `# migrate:name` from `$SETUP/references/migrate.md` into a file outside the repository and run it with bash from the
  repository root. Never edit a block.
- `W` below is `$(git rev-parse --absolute-git-dir)/superspec-migrate`.
- Never edit a file in `openspec/schemas/superspec/` or `.agents/harness/`.
- Section 2 runs in one session without commits per task; its review covers the commit of 2.7. A turn that ends inside it
  can be blocked by the verify gate while tests are red.
- Between 2.1 and the commit of 2.7 no planning file changes and nothing else is committed. Ticks follow in the next commit.
- `AGENTS.md` stays at or under 40 lines; a rule body at or under 4,096 bytes; the rules of one moment under 9,000 bytes.
- Files name no project, project number, issue number, RFC path, field id or board login, and no reviewer model.
- Python stays 3.8 compatible. No new dependency. Tests never sleep or read the clock.
- Commit subjects are Conventional Commits and end with the session's `Co-Authored-By` line. Never skip a hook.
- This change finishes by the old flow, read with `git show 143d8c8b:<path>` (design D8).

## Review Focus

1. A `superspec-…` file in `.agents/rules/`: rejected, although hooked rules may use the scope (1.2).
2. The skill `openspec` missing, or present and not listed: both are found (1.1).
3. The finalize moment over 9,000 bytes: a rule would be left out silently; the moments test fails (2.3).
4. A failed `gh pr create`: the ship rule does not arrive (2.3).
5. An archived `tracker.md` whose pull request is merged: not a resume (2.5, text only; no code reads it).

---

## 1. Before the replace

### Task 1.1: Skills of OpenSpec 2.4.2

**Files:** `.agents/skills/openspec*/`, `.claude/skills/` links, `docs/checks/check_agent_files.py` (`check_documented_skills`),
`docs/checks/test_check_agent_files.py`, `docs/openspec-skills.md`, `CONTRIBUTING.md:97`, `docs/openspec-workflow.md`
(range line, "Generated skills live in").

- [x] **Step 1:** In the test class that holds the "not listed under" case, add two cases with the fixture's own helpers:
  a skill folder `openspec` that the page does not list gives the error `.agents/skills/openspec` "is not listed under";
  a page that lists `openspec` with the folder present gives no finding. Run
  `python3 -I -m unittest discover -s docs/checks -p test_check_agent_files.py`. Expected: both fail.
- [x] **Step 2:** `present` holds the names that are `openspec` or start with `openspec-`. Update the docstring. The run passes.
- [x] **Step 3:** `openspec --version` prints 2.4.2. Run `openspec update --dry-run`, then `openspec update`, then
  `openspec update` again. Expected: 11 skills change, `openspec` and `openspec-onboard` appear with their links, and the
  second run changes nothing (`git status --short` equal before and after).
- [x] **Step 4:** Add both names to the list and `onboard` to the workflow sentence of `docs/openspec-skills.md`. The range
  is `>= 2.3.0, < 3` with "2.4.2 last verified; the lifecycle action needs 2.3.0" in `CONTRIBUTING.md` and
  `docs/openspec-workflow.md`.
- [x] **Step 5:** `python3 -I docs/checks/check_agent_files.py` and `node .agents/harness/instruction-files/cli.mjs lint`
  pass. Commit `chore(agents): regenerate the OpenSpec skills with 2.4.2`.

### Task 1.2: Scope `superspec`

**Files:** `docs/checks/check_agent_files.py` (`SCOPES`, the scope lookup at line 289, `check_hooked_rules`), its test
(`test_hooked_bad_scope_name`).

**Interfaces — produces:** `HOOKED_ONLY_SCOPES = ("superspec",)`; `SCOPES` stays as it is.

- [x] **Step 1:** Add tests: `.agents/hooked-rules/superspec-reminder.md` gives no finding; `.agents/hooked-rules/superspec-.md`
  gives the finding "has an empty topic". In `scripts/tests/test_instruction_files.py` add the violation
  `("hooked-only scope", put(RULES + "superspec-x.md", node_rule()), RULES + "superspec-x.md")`; it passes at once,
  because the harness lint owns that directory. Run both suites. Expected: both new tests of the docs
  suite fail with "has no known scope".
- [x] **Step 2:** Use `SCOPES + HOOKED_ONLY_SCOPES` for hooked rules. Both suites pass.
- [x] **Step 3:** Commit `chore(agents): allow the superspec scope for hooked rules`.

## 2. The migration, in one commit

### Task 2.1: Replace the schema folder

- [x] **Step 1:** The tree is clean, the planning files included. Delete the old `W` of the planning run after a look at
  it, then `BLOCK prepare` and `BLOCK plan`. Expected: 83 added, 2 removed, 7 replaced, 3 unchanged, exact match none,
  fork commit `cf90565`. Other numbers or another commit: design D1.
- [x] **Step 2:** `BLOCK apply`. Expected: `git status` shows changes only in the schema folder, with
  `.superspec-source.yaml`. `openspec schema validate superspec` passes.

### Task 2.2: Decision policy

**Files:** create `openspec/decision-policy.md`; modify `.github/CODEOWNERS`, `docs/checks/check_agent_files.py`
(`CODEOWNER_PATTERNS`, `CODEOWNER_SAMPLE_PATHS`), its test (`EXPECTED_CODEOWNER_PATTERNS` and the list near line 867).

- [x] **Step 1:** Add `/openspec/decision-policy.md` to both test lists. Expected: the pattern test fails.
- [x] **Step 2:** Add it to the two constants and to `CODEOWNERS` with the owner of its neighbours. The suite passes.
- [x] **Step 3:** Copy the template `$SETUP/references/decision-policy.md` and apply the table of design D2. Every other row
  equals the template: `diff` shows only the rows of D2.

### Task 2.3: Rules

**Files:** delete `.agents/hooked-rules/repo-superspec-closeout.md`, `repo-superspec-review-gate.md`,
`repo-review-models.md`; create `superspec-reminder.md` (byte copy of `$SETUP/references/superspec-reminder.md`) and
`repo-ship-flow.md`; modify `AGENTS.md` (generated block), `.agents/harness.json` (three lines of `moved`),
`scripts/hooked-rules.test.mjs`, `docs/checks/test_check_agent_files.py` (`EXPECTED_MOVED_RULES`),
`scripts/tests/test_instruction_files.py` (`MOVED = "repo-real-device-testing.md"`).

- [x] **Step 1:** In `scripts/hooked-rules.test.mjs` set `RULES` to commit-types, pre-push-checks, real-device-testing,
  ship-flow, `superspec-reminder`, in this order, and the moments to this table (C, P, D, S, R are the five):

  | Skill | Rules | | Command | Rules |
  |---|---|---|---|---|
  | ff-change | D R | | `openspec new change x` | none |
  | propose | D | | `openspec instructions` brainstorm, proposal, design, specs, verify | R |
  | new-change | R | | `openspec instructions` tasks, plan | D R |
  | continue-change | D S R | | `openspec instructions finalize` | C P D S R |
  | apply-change | C D R | | `gh pr create`, `gh pr ready 5`, `gh pr merge 5` | S |
  | verify-change | D R | | `git push origin x` (succeeded) | R |
  | sync-specs | R | | `openspec status --change x` | none |
  | archive-change | S R | | | |
  | explore | none | | | |

  "commit and pull request forms" expects R beside C and D for `gh pr create`. The stop test expects `superspec-reminder`. A new test: `gh pr ready` in a fresh session is denied once with the
  reminder and then passes; `gh pr create` is denied with C, D and R together and then passes. Add a test that the
  reminder's stop list is exactly `superspec-finalize-pending`. Run `node --test scripts/hooked-rules.test.mjs`. Expected: failures for the
  missing rule files. A moment that differs from the table once the files exist is checked against the real regexes, and
  the spec's table, which must agree, wins.
- [x] **Step 2:** Write `repo-ship-flow.md`. Frontmatter: `skills` continue-change and archive-change; `commands` a regex for
  `openspec instructions finalize` in the form of `repo-commit-types`, and one for `gh pr (create|ready|merge)` in the
  form of the gate there; the pointer: "After verify, the schema's `finalize` step carries the pull request to its merge; `master` also needs
  a branch that is not behind, answered and resolved threads, and `ci-ok` with `pr-title`; tracked work has more steps;
  read this file at finalize if it was not delivered." Body: the six points of design D3 with the texts of the spec, at most 2,000 bytes.
- [x] **Step 3:** Delete, copy, edit `harness.json` and the two Python tests, then run
  `node .agents/harness/rule-engine/cli.mjs pointers`. `pointers --check`, `check`, the node suite, both Python suites and
  `check_agent_files.py` pass; `AGENTS.md` has at most 40 lines; `cmp` of the reminder with the template is silent.

### Task 2.4: Configuration

- [x] **Step 1:** In `openspec/config.yaml` remove `operations:` and the review-gate comment, and set `rules` for proposal,
  design, specs, tasks and plan to this one entry: "When the review of this file alone ended, add the line
  `Reviewed: <artifact>, <rounds> rounds, <outcome>` under \"Decided without you\" in the change's `brainstorm.md`."
- [x] **Step 2:** Run the block `# onboard:lifecycle` of `$SETUP/SKILL.md`. Expected: `dirty:`, from
  step 1, and `wrote: openspec/config.yaml`.
  `openspec lifecycle actions --at change.apply.completed --json` lists `superspec-apply-completed`, and
  `openspec instructions design --change migrate-superspec-to-fork --json` holds the rule.

### Task 2.5: Tracked work

**Files:** `docs/superspec-workflow.md`, `.agents/rules/repo-tracker-intake.md`, `.agents/skills/github-project/SKILL.md`.

- [x] **Step 1:** In the page delete *Reviewer brief*, *Review passes and caps*, *Revision binding*, *Escalation*,
  *Closeout* and *Monitoring*. The opening names the two rules that cite the page and says that the schema owns the steps.
  Move the tracker parts of *Closeout* into *Tracked work in the ship flow*, with the subsections *The draft pull
  request*, *Marked ready*, *Local merge* and *After the merge*; keep today's sentences about an incomplete `sync`, the
  keyword lag, the rejected or declined push, the blocking list, and the pull request closed without a merge. Drop the parts about archive and doc review.
- [x] **Step 2:** *Resume* covers an archived `tracker.md` whose pull request is missing or open, and sends to
  `openspec/schemas/superspec/entrypoints/ship-resume.md`; a merged or closed one is no resume. *Follow-up work* uses "fits
  the approved scope and needs no new brainstorm". *tracker.md* says that the pull request line is written in the commit
  that records it in the archived `finalize.md`. No "closeout" remains.
- [x] **Step 3:** The tracker rule keeps its first sentence and gains one line: from the draft pull request on, read
  *Tracked work in the ship flow*. The skill cites the new subsections; step 4 also greps
  `openspec/changes/archive/*/tracker.md` and reads the pull request's state; step 10 names the archived `--change-dir`.
- [x] **Step 4:** Check: every section that the two rules and the skill name in italics with this page is a heading of it
  (a grep per name); the page has no model name and no concrete project.

### Task 2.6: Other pages

- [x] **Step 1:** `docs/openspec-workflow.md`: the fork section says source, stamp, "never edit", update by the setup skill
  with a report in `openspec/superspec-updates/`, where local needs go, and that a defect is reported to the fork.
  `docs/hook-delivered-rules.md`: the table and "The block brings the reminder". `docs/ci.md`: after "is not required",
  the sentence of design D4, and `CONTRIBUTING.md` points to it. `docs/github-project-setup.md`: lines 6 and 27. `docs/AGENTS.md:3`: "the superspec fork
  (version 6)".
- [x] **Step 2:** Delete `docs/dev/specs/superspec-review-gate.mdx` and `superspec-closeout.mdx` with their two lines in
  `docs.json`. The docs suite and the site guard pass; the guard may warn that the two specs have no wrapper.

### Task 2.7: Commit

- [x] **Step 1:** List every changed path outside the schema folder in `W/extra`, one file per line, from
  `git status --porcelain --untracked-files=all`. `BLOCK record`.
- [x] **Step 2:** `openspec schema validate superspec`, the Superpowers loop of `$SETUP/SKILL.md` step 5 and
  `openspec validate --all` pass; all suites of the touched nodes pass. After a fix run `BLOCK record` again.
- [x] **Step 3:** Write `W/report.md` in the form the skill gives, with one row per plan entry that is not unchanged, one
  per rule found, and the dropped diff whole. `BLOCK report`.
- [x] **Step 4:** Check the commit subject of `BLOCK commit` against the Conventional Commits rule, then run it. The owner's
  approval is design D1's. Its message has no trailer: amend the
  local commit once with the session's `Co-Authored-By` line. Expected: one commit, a clean tree. Tick 2.1 to 2.7 and commit the ticks.

## 3. Acceptance

### Task 3.1: One-time checks

- [x] **Step 1:** `diff -r` of the folder and the fork's at the stamped commit shows only `.superspec-source.yaml`.
- [x] **Step 2:** A throwaway script outside the repository resolves every relative Markdown link and every backticked
  `openspec/schemas/superspec/…` path of the folder's files. Expected: none missing; a miss is reported to the fork.
- [x] **Step 3:** `git grep` for the three rule names, the six removed sections, the path of the schema's `INTEGRATION.md`
  and "schema version v5" outside the archive, `docs/superpowers/`, the update report, the frozen evidence, the live specs that this change's
  deltas replace, and this change. Expected: nothing.

### Task 3.2: Live sessions

- [x] **Step 1:** In a throwaway clone of HEAD with a change that has an `apply.md` and a stand-in `gh` first in `PATH`, start
  Claude Code: invoke the archive skill, run `gh pr create`, retry it, run `openspec instructions finalize`, and end a
  turn after the apply skill. Expected: S and R at the skill, one denial with C and D and a passing retry, all five rules at finalize,
  one blocked turn end with the reminder.
- [x] **Step 2:** The same on OpenCode with a running server. Record both versions and every result for the pull request.
- [x] **Step 3:** Ask one session what follows the last task: it runs the lifecycle lookup and names `apply-completed.md`.

### Task 3.3: Suites

- [x] **Step 1:** Run the scripts, docs, verify and node suites and `openspec validate --all`, at most three at a time.
  Expected: all pass.

### Task 3.4: Notes for the pull request

- [x] **Step 1:** Write the list of task 3.4 into `apply.md` under "Notes for the pull request", with the results of 3.2.
