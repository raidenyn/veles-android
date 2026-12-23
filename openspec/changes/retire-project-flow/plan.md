Planning: detailed

# Retire the Repository's Board Tool: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Leave the project conductor as the only writer of the board, and give a conductor run its policy rows and its
turn-end guard.

**Architecture:** One commit removes the tool with its contract tests. One rule and one page replace the intake texts.
The conductor's rows are copied into the policy, and the harness tool `conductor-guards` is installed by its own command.

**Tech Stack:** Python 3.8+ standard library with `unittest`, Node 24+ with `node --test`, Markdown, GitHub Actions YAML.

**Spec:** `design.md` and `specs/` in this directory. Task numbers match `tasks.md`.

## Global Constraints

- `HS` below is the folder `skills/harness-setup/assets` of `raidenyn/agentic-development-skills` at tag `v5.0.1`.
  `PC` is the installed skill `project-conductor` 7.1.0.
- Never edit a file in `.agents/harness/` or `openspec/schemas/superspec/`; only a tool's own `install` writes the first.
- `AGENTS.md` stays at or under 40 lines (39 now, one pointer line comes); a `repo-*` rule at or under 4,096 bytes.
- Files outside `openspec/` name no project, project number, issue number, field id or board login.
- A test goes only when the thing it tests is gone. No other assertion changes, except names on a list.
- Python stays 3.8 compatible. No new dependency. Tests never sleep or read the clock.
- Commit subjects are Conventional Commits and end with the session's `Co-Authored-By` line. Never skip a hook.
- `git add` new and deleted files before `docs/checks/check_site.py`: it reads the tracked tree.

## Review Focus

1. A checkout without a run mark: the guard must do nothing at all, neither at a turn end nor at a subagent call (3.2).
2. A second session in a run's checkout, such as a reviewer: it is not held (3.2).
3. A damaged run mark: the turn end passes, it never locks a session (3.2).
4. A contract helper that another test still uses is deleted with the block: the suite would fail to load (1.1).
5. The preamble copied with its quote marks: the onboarding reports it as missing (3.1).

---

## 1. The board tool goes

### Task 1.1: The tool and its contracts

**Files:** delete `scripts/project_flow.py`, `scripts/tests/test_project_flow*.py`, `scripts/tests/project_flow_fake.py`,
`scripts/tests/fixtures/project_flow/`, `.github/workflows/project-flow.yml`, `.github/project-flow.json`. Modify
`.github/components.json`, `verify/check-remote-code.mjs:111-112`, `verify/test/workflow-contracts.test.mjs`,
`scripts/tests/test_components.py`, `native-bridge/installer/scripts/test_build_contract.py`, `scripts/AGENTS.md`,
`docs/verify.md:269`.

- [x] **Step 1:** Record the number of tests of the three suites that change: scripts, workflow contracts, installer scripts.
- [x] **Step 2:** Delete the files. Remove the two entries of `global-overrides`, the two scopes with their comment, the
  test `test_project_flow_files_select_tooling`, the test `test_project_flow_stays_outside_the_release_boundary`, and in
  `workflow-contracts.test.mjs` the two names on the scope list and the whole block from the comment
  `// project-flow.yml (design D8)` up to the comment `// publish-release.yml (design D4)`. A search showed that no helper
  of that block is used outside it: `jobStepTexts`, `stepKey`, `stepBlock`, `stepRunScript`,
  `assertDefaultBranchCheckouts`, `runBash`, `assertDailySchedule`, `DEFAULT_BRANCH_REF`.
- [x] **Step 3:** In `scripts/AGENTS.md` remove the command line and the sentence about exit codes and set-up; the sentence
  about `scriptsTest` stays. In `docs/verify.md` the example list names only the three other commands.
- [x] **Step 4:** Run `python3 -I scripts/components.py check`, the scripts suite, `node --test verify/test/workflow-contracts.test.mjs`
  and `python3 -m unittest` for the installer contract. Expected: all pass; the counts fall by exactly the removed tests.
- [x] **Step 5:** Commit `chore(agents): remove the project flow tool`, together with 1.2, because
  the skill calls the deleted script.

### Task 1.2: The skill

- [x] **Step 1:** Delete `.agents/skills/github-project/` and the link `.claude/skills/github-project`.
- [x] **Step 2:** `python3 docs/checks/check_agent_files.py --root .` and `node .agents/harness/instruction-files/cli.mjs lint`
  pass. Commit with 1.1.

Between this commit and 2.2 the intake rule names a script and a skill that are gone. Nothing runs in that state: it is
inside one branch.

## 2. The rule and the page

### Task 2.1: The checks expect the new names

**Files:** `docs/checks/check_agent_files.py` (`CODEOWNER_PATTERNS`, `CODEOWNER_SAMPLE_PATHS`),
`docs/checks/test_check_agent_files.py` (`EXPECTED_CODEOWNER_PATTERNS`, `EXPECTED_REPO_RULES`, the pattern list of
`test_codeowners_missing_entry_fails`, the sample list at line 943).

- [x] **Step 1:** In both files replace `/docs/superspec-workflow.md` by `/docs/project-board.md`,
  `docs/superspec-workflow.md` by `docs/project-board.md`, and in the test `repo-tracker-intake.md` by
  `repo-project-board.md`.
- [x] **Step 2:** Run `python3 -I -m unittest discover -s docs/checks -p 'test_*.py'`. Expected: the settings test fails on
  `alwaysOn`, and the check of the real tree fails on `CODEOWNERS`. Commit with 2.2.

### Task 2.2: The rule, the page and their users

**Files:** create `.agents/rules/repo-project-board.md`, `docs/project-board.md`; delete
`.agents/rules/repo-tracker-intake.md`, `docs/superspec-workflow.md`, `docs/github-project-setup.md`; modify
`AGENTS.md:27`, `.agents/harness.json` (`alwaysOn`), `.github/CODEOWNERS:11`, `.mintignore:12`, `docs.json:71`,
`docs/documentation-site.md:9`, `docs/openspec-workflow.md:42`.

- [x] **Step 1:** Write the rule with exactly this body:

```markdown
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
```

- [x] **Step 2:** Write `docs/project-board.md`, at most 80 lines, with these headings and facts, and no command or
  procedure that a linked skill owns:
  - *Who writes the board*: the conductor claims tasks and moves them; the owner moves tasks to Ready; nothing in this
    repository writes a board or holds a token for one. Links to the skills `project-conductor` and `task-run` in
    `raidenyn/agentic-development-skills`.
  - *Start a task*: set it to Ready; it starts when a slot is free and no open issue blocks it; Ready tasks start by issue
    number, and the board's thread can put a Ready task first. Nothing moves a task to Ready when its blockers close.
  - *A session you start yourself*: the points of the rule in the owner's words.
  - *Follow-up issues*: the body names the pull request, the change folder and the place where the work was found; it is
    a sub-issue of the current issue when there is one; one native blocked-by link per issue it must wait for; no board,
    no milestone. `gh issue create --parent <n> --blocked-by <n>` sets both links.
  - *What a conductor run finds here*: the rows "In a conductor run" of `openspec/decision-policy.md`, and the rule
    `conductor-run` of the harness tool `conductor-guards` ([hook-delivered rules](hook-delivered-rules.md)).
  - *Take a task back*: stop it in the task's thread, then move the item out of In progress and In review.
  - *Hold the board*: set `conductor: held` in the settings block of the board's readme; running threads are not stopped.
- [x] **Step 3:** Compare the page's claims about the conductor with `PC/SKILL.md` ("How an item is run", "Onboard a
  board") and `PC/references/board-thread.md`. A claim that does not hold is corrected in the page and listed.
- [x] **Step 4:** Replace the names in the modified files; `docs.json:71` becomes `docs/project-board`. In
  `docs/openspec-workflow.md` the row becomes `| what a session does with an issue or a board | [`docs/project-board.md`](project-board.md) |`.
- [x] **Step 5:** `git add -A`, then the docs suite, `python3 docs/checks/check_agent_files.py --root .`, `python3 docs/checks/check_site.py` and
  `node .agents/harness/instruction-files/cli.mjs lint` pass. Commit
  `docs(agents): replace tracker intake with the project board rule`, with 2.1 and 2.3.

### Task 2.3: The ship rule

- [x] **Step 1:** In `.agents/hooked-rules/repo-ship-flow.md` remove `tracked work has more steps; ` from the pointer and
  the bullet *Tracked work*. Run `node .agents/harness/rule-engine/cli.mjs pointers`.
- [x] **Step 2:** `pointers --check`, `rule-engine check` and `node --test scripts/hooked-rules.test.mjs` pass. When its
  test `texts` names tracked work, that expectation goes with it.

## 3. What a conductor run needs

### Task 3.1: The policy rows

- [x] **Step 1:** In `openspec/decision-policy.md` remove the row of `scripts/project_flow.py`. Copy the preamble of
  `PC/references/decision-policy-rows.md` above the table as plain text, without the quote marks, and its nine rows
  directly before "No row fits". The rows under "Earlier wording" are not copied.
- [x] **Step 2:** Run the comparison script of `PC/references/onboarding-github.md`, section *Conductor rows*, on the
  file. Expected: no output. Commit `chore(agents): add the conductor's rows to the decision policy`.

### Task 3.2: Tests of the guard

**Files:** `scripts/hooked-rules.test.mjs`, `docs/checks/test_check_agent_files.py` (the `rule-engine` section).

**Interfaces — consumes:** the file's `makeRepo()` with `hook`, `ran`, `before`, `stop`, `write`, `dir`. The fixture's git
dir is `<dir>/.git`. A mark is `{ "launchKey": "k", "phase": "implement", "handoff": null }`.

- [x] **Step 1:** Add the test `conductor run is held until its hand-off`, one repository, each session a new id, and the
  cases without a mark as a test of their own. `running` is defined as in the finalize test. `RUN`, read inside the test, is the body of `.agents/harness/conductor-guards/rules/conductor-run.md`:

```js
// no mark
assert.equal((await repo.stop("none")).blocked, false)
assert.equal((await repo.hook("PreToolUse", "none", agent())).denied, false)
// an open mark, owned by the session whose shell call follows it
mark({ phase: "implement", handoff: null })
await repo.ran("owner", "true")
assert.ok((await repo.hook("PreToolUse", "owner", agent())).denied)
assert.equal((await repo.hook("PreToolUse", "owner", agent({ run_in_background: false }))).denied, false)
assert.equal((await repo.stop("owner", running)).blocked, false)
const held = await repo.stop("owner")
assert.ok(held.blocked && held.text.includes(RUN))
assert.equal((await repo.stop("owner")).blocked, false)
assert.equal((await repo.stop("reviewer")).blocked, false)
// a hand-off, and a damaged mark
mark({ phase: "implement", handoff: "pr-armed" }); stop of a new session is not blocked
write "{" as the mark; stop of a new session is not blocked
```

  `agent(input)` is a `PreToolUse` of `Agent` with a prompt that starts with the marker
  `<!-- superspec:child-role=reviewer-docs -->`, so that the writing-helper guard does not answer instead. The next
  subagent call needs the first one ended (`PostToolUse` of the same tool) or another session id.
- [x] **Step 2:** Add the case that no conductor rule denies `gh pr ready 1` or `gh pr merge 1` without a mark: the
  answer's text never holds `conductor-guards` or the text of `head-review-ready`.
- [x] **Step 3:** The settings test expects `rules: ["harness-read-only", "conductor-run"]` and
  `stops: ["superspec-finalize-pending", "conductor-phase-open"]`.
- [x] **Step 4:** Run both suites. Expected: the test with a mark fails at the denied subagent, and the settings
  test fails; the cases without a mark pass. Commit with 3.3.

### Task 3.3: Install the guard

**Files:** `.agents/harness/conductor-guards/` and `lock.json` (by the install), `.agents/harness.json`, `AGENTS.md`
(pointer block), `.github/workflows/check-tooling.yml`, `docs/hook-delivered-rules.md`.

- [x] **Step 1:** `node HS/conductor-guards/cli.mjs install`, from the repository root. Set the two lists of 3.2 step 3 in
  `.agents/harness.json`. Run `node .agents/harness/rule-engine/cli.mjs pointers`.
- [x] **Step 2:** In `check-tooling.yml`, after the superspec guards, add the step
  `Check the agent harness conductor guards copy and settings` with `node .agents/harness/conductor-guards/cli.mjs check`.
- [x] **Step 3:** In `docs/hook-delivered-rules.md`: the tool in the list of tools (now four), a row `conductor-run` in the
  table of rules, and a short section *The conductor run* that says when it holds, what it denies, that `head-review-ready`
  stays off and why. The section *Verified tools* gets the results of 4.2.
- [x] **Step 4:** The tests of 3.2, `node --test verify/test/workflow-contracts.test.mjs`, every tool's `check`,
  `pointers --check` and the instruction-file lint pass; `wc -l AGENTS.md` prints 40 or less. Commit
  `chore(agents): guard conductor runs with conductor-guards`.

## 4. Acceptance

### Task 4.1: No old names

- [x] **Step 1:** Run `git grep -n -I -E "project[-_]flow|github-project|PROJECT_URL|PROJECT_TOKEN|tracker-intake|docs/superspec-workflow" -- ':!openspec'`.
  Expected: only `docs/dev/specs/github-project-automation.mdx`, `docs/dev/specs/superspec-tracker-intake.mdx` and their two
  lines in `docs.json`. Search also for `tracker\.md`. Expected: nothing.

### Task 4.2: Live sessions

- [x] **Step 1:** In a throwaway clone with a local remote and stand-ins for the two gate commands, one new session each of
  Claude Code and of OpenCode (running server): a turn end without a mark; a turn end with an open mark; the message "take
  the next task". A fake `gh` first on `PATH` logs its calls, so a board write would show and none reaches GitHub.
- [x] **Step 2:** Write the table with the tool versions into the receipt and into `docs/hook-delivered-rules.md`. A step
  that a tool cannot show is named there. Commit `docs(agents): record the live runs of the conductor guard`.

### Task 4.3: Every suite

- [x] **Step 1:** Run every suite, the independent ones side by side. Expected: all pass, and the lost test count equals
  the removed tests of 1.1. Then `node .agents/harness/verify-gate/cli.mjs run turn-end` passes.

The work at the archive and the text of the pull request are listed at the end of `tasks.md`.
