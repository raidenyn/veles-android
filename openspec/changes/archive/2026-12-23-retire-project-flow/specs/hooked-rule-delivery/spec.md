## ADDED Requirements

### Requirement: A conductor run is held until its hand-off
The harness tool `conductor-guards` SHALL be installed, and its rule `conductor-run` SHALL hold the turn end of a session
whose checkout has the run mark `<git dir>/agent-harness/conductor-run.json` with an open phase: once per phase, with the
rule's text. The turn end MUST pass while subagents or background work of the session run, and in a session that does not
own the run, such as a reviewer in the same checkout. A checkout without the mark MUST NOT be held.

With the stop switched on, the tool also denies the main agent of a Claude Code session that holds the run a subagent
that is not started with `run_in_background: false`, so that its work stays visible in the task's thread. Its rule `head-review-ready` MUST stay off, so that a pull
request of an ordinary session is not held back.

#### Scenario: Open phase
- **WHEN** the run mark has the phase `implement` and no hand-off, and the main agent ends its turn
- **THEN** the turn end is blocked with the text of `conductor-run`, and the next turn end in that phase passes

#### Scenario: Background subagent in a run
- **WHEN** the run mark is open and the main agent of Claude Code starts a subagent without `run_in_background: false`
- **THEN** the call is denied with the text that asks for the foreground, and the same call with `false` passes

#### Scenario: Another session in the checkout
- **WHEN** a session that does not own the open run ends its turn in the checkout
- **THEN** its turn end is not blocked by `conductor-run`

#### Scenario: Ordinary session
- **WHEN** the checkout has no run mark
- **THEN** no turn end is blocked by `conductor-run`, no subagent call is denied, and `gh pr ready` and `gh pr merge` are not denied by a conductor rule

#### Scenario: Copy changed
- **WHEN** a file under `.agents/harness/conductor-guards/` differs from the lock
- **THEN** `node .agents/harness/conductor-guards/cli.mjs check`, which CI runs, fails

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

**Shipped rules.** The `rule-engine` section of `.agents/harness.json` MUST switch on exactly the shipped rules
`harness-read-only` and `conductor-run` and the stop predicates `superspec-finalize-pending` and `conductor-phase-open`.
A test MUST pin the section exactly.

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
- **WHEN** a change removes one of the two shipped rules or of the two stop predicates from the settings, or adds another shipped rule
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
  the two required checks;
- real-device testing: a behaviour change needs a real device, emulator or Chrome run before it is called done,
  stated in the PR or report;
- pre-push checks: before a push, commit and run `node .agents/harness/verify-gate/cli.mjs run task-end`, whose pass
  the push gate requires;
- harness copies: `.agents/harness/` is never edited by hand;
- conductor run: the phase is handed off before the turn ends.

#### Scenario: Stale block
- **WHEN** a hooked rule's `pointer` changes and the block is not regenerated
- **THEN** `pointers --check` and the agent-file check fail

#### Scenario: Pointer without hooks
- **WHEN** the hooks are disabled in the host and a session starts at the repository root, with no parent `CLAUDE.md` or `CLAUDE.local.md`
- **THEN** the agent's context contains the pointer block, including the reminder's pointer to the decision policy

#### Scenario: Pre-push pointer names the verify command
- **WHEN** the pointer block is generated from `.agents/hooked-rules/repo-pre-push-checks.md`
- **THEN** its line names `node .agents/harness/verify-gate/cli.mjs run task-end`, does not name `verify.py` as the required command, and keeps the rule's moments, `openspec instructions finalize` and before `git push`
