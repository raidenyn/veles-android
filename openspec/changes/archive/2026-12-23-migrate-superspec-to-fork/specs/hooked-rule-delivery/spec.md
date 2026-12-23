## MODIFIED Requirements

### Requirement: Hooked rule files
The repository SHALL keep each hook-delivered rule as one file in the flat directory `.agents/hooked-rules/`, named
`<scope>-<topic>.md` with the scope vocabulary of `.agents/rules/`
and the scope `superspec`, which only this directory allows.

**Format.** The format is the one of the harness tool `rule-engine`: a frontmatter with the required `pointer` and the
lists `skills`, `commands`, `gates`, `requires`, `exempt`, `stops` and `protects`, and a body of at most 4,096 bytes. A
rule MUST NOT list an `opsx:` skill name. `node .agents/harness/rule-engine/cli.mjs check` MUST be the only judge of the
format, the regexes, and the proof, stop and shipped-rule names.

**Names.** `docs/checks/check_agent_files.py` MUST check the file names, their scope and the flat folder, because the
tool accepts any file name.

**Shipped rules.** The `rule-engine` section of `.agents/harness.json` MUST switch on exactly the shipped rule
`harness-read-only` and the stop predicate `superspec-finalize-pending`. A test MUST pin the section exactly.

**Loading.** A hooked rule MUST NOT be loaded at session start in any tool.

#### Scenario: Valid rule
- **WHEN** `rule-engine check` runs on this repository
- **THEN** it passes, and every file in `.agents/hooked-rules/` is a loaded rule

#### Scenario: Invalid frontmatter
- **WHEN** a rule has an unknown key, a duplicate key, `gates: []`, an unbalanced regex, an unknown stop predicate, an `opsx:` skill name or no trigger list
- **THEN** the agent-file check fails and names the file

#### Scenario: Stop-only rule
- **WHEN** a rule's only trigger list is `stops`
- **THEN** it is valid

#### Scenario: Proof keys
- **WHEN** a rule has an unknown proof name, `requires` without `gates`, or `exempt` without `requires`
- **THEN** the agent-file check fails and names the file; with `gates`, `requires: ["verify-task-end-pass"]` and an `exempt` regex it passes

#### Scenario: Bad file name
- **WHEN** a file in `.agents/hooked-rules/` has a scope that is not in the vocabulary, or lies in a subfolder
- **THEN** the agent-file check fails and names it

#### Scenario: Superspec scope
- **WHEN** `superspec-reminder.md` lies in `.agents/hooked-rules/`, or a `superspec-…` file lies in `.agents/rules/`
- **THEN** the agent-file check accepts the first and rejects the second

#### Scenario: Body too large
- **WHEN** a rule body is 4,097 bytes
- **THEN** the agent-file check fails, and at 4,096 bytes it passes

#### Scenario: Settings loosened
- **WHEN** a change removes `harness-read-only` or `superspec-finalize-pending` from the settings, or adds another shipped rule
- **THEN** the test that pins the section fails

#### Scenario: Not loaded up front
- **WHEN** a session starts in Claude Code, OpenCode or Antigravity and no moment or gate has fired
- **THEN** no file under `.agents/hooked-rules/` is in the agent's context

### Requirement: Pointer block in the root AGENTS.md
The root `AGENTS.md` SHALL carry a generated block between `<!-- hooked-rules:begin -->` and
`<!-- hooked-rules:end -->`, under a `## Hook-delivered rules` heading. It MUST hold one line per hooked rule and per
shipped rule that is switched on (its `pointer`, then its path) and nothing else. Each `pointer` MUST itself say when to read the rule's file (it names
the moments in words), so the block needs no separate explanatory sentence.

`node .agents/harness/rule-engine/cli.mjs pointers` writes the block, and `pointers --check` MUST fail when it is
stale. Each pointer MUST keep its rule's must-never-miss fact always on:

- commit types: the Conventional Commits format rule;
- reminder: before each superspec step its instructions are read again, and `openspec/decision-policy.md` decides;
- ship flow: which project checks the verify step uses, what `master` needs beside the schema's flow, a branch that is not behind, answered and resolved threads and
  the two required checks, and that a tracked change has more steps;
- real-device testing: a behaviour change needs a real device, emulator or Chrome run before it is called done,
  stated in the PR or report;
- pre-push checks: before a push, commit and run `node .agents/harness/verify-gate/cli.mjs run task-end`, whose pass
  the push gate requires;
- harness copies: `.agents/harness/` is never edited by hand.

#### Scenario: Stale block
- **WHEN** a hooked rule's `pointer` changes and the block is not regenerated
- **THEN** `pointers --check` and the agent-file check fail

#### Scenario: Pointer without hooks
- **WHEN** the hooks are disabled in the host and a session starts at the repository root, with no parent `CLAUDE.md` or `CLAUDE.local.md`
- **THEN** the agent's context contains the pointer block, including the reminder's pointer to the decision policy

#### Scenario: Pre-push pointer names the verify command
- **WHEN** the pointer block is generated from `.agents/hooked-rules/repo-pre-push-checks.md`
- **THEN** its line names `node .agents/harness/verify-gate/cli.mjs run task-end`, does not name `verify.py` as the required command, and keeps the rule's moments, `openspec instructions finalize` and before `git push`

### Requirement: Moments
Each rule SHALL arrive as added context, without blocking, at the moments listed here. A skill moment is a skill call by
the model, a prompt whose first word is `/<skill>`, or a read of that skill's `SKILL.md`. A command moment is a matching
shell command that succeeded.

| Rule | Skills (`openspec-…`) | Commands |
|---|---|---|
| `repo-commit-types` | apply-change | `openspec instructions finalize` |
| `repo-pre-push-checks` | none | `openspec instructions finalize` |
| `repo-real-device-testing` | ff-change, propose, continue-change, apply-change, verify-change | `openspec instructions` of tasks, plan, finalize |
| `repo-ship-flow` | continue-change, verify-change, archive-change | `openspec instructions` of verify, finalize; `gh pr create`, `gh pr ready`, `gh pr merge` |
| `superspec-reminder` | new-change, continue-change, ff-change, apply-change, verify-change, sync-specs, archive-change | `git push`; every `openspec instructions` |

The same trigger MUST NOT add a rule twice
in one context until a compaction or an edit of the rule. A different trigger adds it again.

**Tests.** A test MUST send each listed moment through the real hook entry with the real rule files and settings, and
MUST fail unless exactly the listed rules arrive, each with its whole text. Because the engine leaves out a rule that
does not fit its 9,000-byte limit, this test also fails when a moment grows over the limit.

#### Scenario: Skill invoked by the model
- **WHEN** the model invokes `openspec-apply-change`
- **THEN** the commit-types rule is added to context, and a later `git commit` in that context is not blocked

#### Scenario: Skill invoked by the user
- **WHEN** the user's prompt starts with `/openspec-apply-change`
- **THEN** the rule is added to that prompt's context

#### Scenario: Skill file read
- **WHEN** the agent reads `.agents/skills/openspec-apply-change/SKILL.md`
- **THEN** the rule is added to context

#### Scenario: Successful workflow command
- **WHEN** `openspec instructions finalize --change x` succeeds, and the agent then runs `git commit`
- **THEN** the rule was added to the first call's output, and the commit is not blocked

#### Scenario: Failed workflow command
- **WHEN** `openspec instructions finalize` fails
- **THEN** no rule is added

#### Scenario: Same skill in another form
- **WHEN** the model invokes `openspec-apply-change` and then reads its `SKILL.md`
- **THEN** the read adds no text

#### Scenario: Pending rule at a moment
- **WHEN** `git commit` was denied with the commit-types rule, and the apply skill is then invoked
- **THEN** the rule is added to context, and a later `gh pr create` is not denied by that rule

#### Scenario: Repeat of the same trigger
- **WHEN** `openspec instructions finalize` succeeds twice in one context without a compaction
- **THEN** the second call adds no text

#### Scenario: Different trigger
- **WHEN** the reminder was delivered by the apply skill and `openspec instructions finalize` then succeeds
- **THEN** the reminder is added again

#### Scenario: Finalize instructions
- **WHEN** `openspec instructions finalize --change x` succeeds
- **THEN** the commit-types rule, the pre-push rule, the real-device rule, the ship rule and the reminder arrive together, each whole

#### Scenario: After compaction
- **WHEN** a rule was delivered by a trigger, the context compacts, and the same trigger fires
- **THEN** the rule is added again

#### Scenario: Moment over the limit
- **WHEN** a rule grows so that the apply moment exceeds 9,000 bytes
- **THEN** the test of that moment fails and names the missing rule

### Requirement: Gates block once
The commit-types rule SHALL gate `git commit`, `gh pr create` and `gh pr edit`, the real-device rule SHALL gate
`gh pr create`, and the reminder SHALL gate `gh pr create` and `gh pr ready`. A gated command in a context that has not received the rule MUST be denied once, with the rule's text as
the reason, and the retry MUST pass, also with a changed message or title. A subagent and its parent MUST NOT share the
delivery, and a compaction MUST make the gate act again. Until a retry or a moment confirms the delivery, a command that
matches another gate of the same rule is denied once more.

**Matcher forms.** The `git commit` gate MUST match `git`, then anything up to a shell operator, then the word `commit`.
That covers environment-variable prefixes and git global options. The engine blanks quoted text, comments and heredoc
bodies before it matches. So a command inside a quoted string, a quoted program name, and commands reached only through
variables, aliases or scripts are out of scope, and a quoted mention of a gated command is not denied.

#### Scenario: Block once, then retry
- **WHEN** an agent with no delivery runs `git commit -m "feat: x"` and then `git commit -m "docs: x"`
- **THEN** the first call is denied with the commit-types rule, and the second passes

#### Scenario: Draft marked ready
- **WHEN** an agent that has not received the reminder runs `gh pr ready` twice
- **THEN** the first call is denied with the reminder, and the second passes

#### Scenario: Matched forms
- **WHEN** the call is any of these forms:
  - `git -C "work tree" commit`;
  - `git -C "work;tree" commit`;
  - `git -c k=v commit`;
  - `git --no-pager commit`;
  - `git --git-dir="a b/.git" commit`;
  - `git --work-tree . commit`;
  - `GIT_AUTHOR_NAME=x git commit`;
  - `git add -A && git commit -m x`;
  - `gh pr create --fill`;
  - `gh pr edit 5 --title x`.
- **THEN** a table-driven test shows that the gate matches each of them

#### Scenario: Boundary
- **WHEN** the call is `bash -c "git commit -m x"` or `"git" commit -m x`
- **THEN** the gate does not match, and a test records both as accepted out-of-scope forms

#### Scenario: Accumulated pending patterns
- **WHEN** the sequence is: `git commit` denied, `gh pr create` denied, then `git commit` again
- **THEN** the third call passes

#### Scenario: Quoted mention
- **WHEN** the call is `git log --grep "git commit"`, or a heredoc whose body holds the words `git commit`
- **THEN** the call passes

#### Scenario: Subagent isolation
- **WHEN** the parent context received the rule and a subagent then runs `git commit`
- **THEN** the subagent's call is denied

#### Scenario: Re-arm after compaction
- **WHEN** the rule was delivered, the context compacts, and no moment fires before the next `git commit`
- **THEN** that `git commit` is denied again

### Requirement: Stop gate
The reminder SHALL declare the stop predicate `superspec-finalize-pending`, which the harness tool
`superspec-guards` provides. In a session that invoked the `openspec-apply-change` skill, a turn end of the main context
MUST be blocked with the reminder while a change named in that session has an `apply.md` and no `finalize.md`, once
after apply and once more after a passing verify of the same iteration. The predicate MUST read the receipts as the
schema writes them: the `**Iteration**:` line with or without backticks, and the ticked decision box of `verify.md`.

These turn ends MUST pass: a second one in the same phase, one whose newest `verify.md` has the FAIL box ticked for that
iteration, one after finalize or archive in any checkout, one in a session that never invoked the apply skill, one
while a subagent of the session still runs, and a subagent's own. The scenarios below that expect a block assume that the session invoked the apply skill.

#### Scenario: New apply iteration
- **WHEN** the stop was blocked in both phases of iteration 1 and apply writes iteration 2
- **THEN** the next stop is blocked once

#### Scenario: Stall after apply
- **WHEN** the session ran `openspec status --change demo`, `apply.md` exists, there is no `verify.md` and no `finalize.md`, and the main agent stops
- **THEN** the stop is blocked with a line naming `demo` and the reminder

#### Scenario: Second stop passes
- **WHEN** the stop was blocked and the agent stops again in the same phase
- **THEN** the stop passes

#### Scenario: Stall after a passing verify
- **WHEN** after that, verify writes a passing `verify.md` at the same iteration and the agent stops
- **THEN** the stop is blocked once more

#### Scenario: Failing verify
- **WHEN** `verify.md` at the newest iteration has the FAIL line ticked
- **THEN** the stop passes

#### Scenario: Earlier failing verify
- **WHEN** `verify.md` records iteration 1 with FAIL ticked and `apply.md` records iteration 2
- **THEN** the stop is blocked

#### Scenario: Finalized or archived
- **WHEN** any copy has `finalize.md`, or an archived copy of the change exists in any checkout
- **THEN** the stop passes

#### Scenario: Receipts in a linked worktree
- **WHEN** the session runs in the main working tree and `apply.md` exists only in a linked worktree
- **THEN** the change is found and the stop is blocked

#### Scenario: Unrelated session
- **WHEN** a session never ran an `openspec` command naming the change, and the change has `apply.md` and no `finalize.md`
- **THEN** that session's stop passes

#### Scenario: Delegated verify or review session
- **WHEN** a session that did not invoke the apply skill ran `openspec status --change demo` and
  `openspec instructions apply --change demo`, and `demo` has `apply.md` and no `finalize.md`
- **THEN** that session's stop passes

#### Scenario: Name in another command
- **WHEN** the only mention of the change is in `grep -- "--change demo" notes.txt`
- **THEN** the change is not added to the set

#### Scenario: Stop hook already active in the same phase
- **WHEN** Claude Code sends `Stop` with `stop_hook_active` true and the phase already has a record
- **THEN** the stop passes and no record is written

#### Scenario: Continued turn reaches a new phase
- **WHEN** the stop after apply was blocked, the agent continued in the same turn, wrote a passing `verify.md` and stops with `stop_hook_active` true
- **THEN** the stop is blocked once more

#### Scenario: Compaction does not reset the record
- **WHEN** the stop was blocked, the context compacts, and the agent stops in the same phase
- **THEN** the stop passes

#### Scenario: Subagent still running
- **WHEN** a pending change would block the stop, but a background subagent of the session still runs
- **THEN** the stop passes and nothing is recorded, so the next stop after the subagent ended is blocked
