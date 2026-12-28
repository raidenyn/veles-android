# hooked-rule-delivery Specification

## Purpose
Deliver agent rules at the moments they apply instead of loading them at session start, and deliver them again after a conversation is summarized, through the agent harness hooks in Claude Code and OpenCode, so that a rule costs no context until it is needed and is not forgotten in a long session. A one-line pointer per rule stays always on as the fallback for tools without hooks. This capability covers this repository's rules with their moments and gates, the proof a push needs, the finalize reminder, the pointer block, the hook wiring, the live acceptance and the documentation; how the engine works belongs to the harness tools.

## Requirements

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
- real-device testing: a behaviour change needs automated tests, and a change that touches the contract with real
  devices, or behaviour that only a device case checks, also needs a run on them, stated in the PR or report;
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

### Requirement: Host adapters
The harness hook runtime SHALL be the only hook of this repository on both hosts; it loads the rule engine, its plug-ins
and the verify gate.

**Claude Code.** `.claude/settings.json` MUST hold, for each of the eight events `PreToolUse` (30), `PostToolUse` (1800),
`PostToolUseFailure` (1800), `UserPromptSubmit` (10), `PreCompact` (10), `Stop` (1800), `SubagentStop` (1800) and
`SessionStart` (10), exactly one entry with no matcher and the one command
`node "$CLAUDE_PROJECT_DIR/.agents/harness/hook-runtime/claude.mjs"`, with the timeout in seconds given here.
`disableAllHooks` MUST NOT be set to a true value.

**OpenCode.** `opencode.json` MUST load the hook runtime's local plugin `./.agents/harness/hook-runtime/opencode`.
Antigravity gets no adapter.

#### Scenario: Claude Code wiring
- **WHEN** `.claude/settings.json` lacks one of the eight events or omits a timeout
- **THEN** the agent-file check fails

#### Scenario: Every event holds the runtime entry
- **WHEN** every event holds the runtime entry alone with its timeout
- **THEN** the agent-file check emits no hook-wiring finding

#### Scenario: Hook wiring drifts
- **WHEN** an event holds a second entry such as the former `agent_rules.py` command, holds a second command, a matcher or another key, or gives another timeout
- **THEN** the agent-file check fails and names the event

#### Scenario: Runtime missing
- **WHEN** the hooks run the runtime and `.agents/harness/hook-runtime/claude.mjs` does not exist
- **THEN** the agent-file check fails and names that file

#### Scenario: OpenCode child or aborted session
- **WHEN** a child session's execution succeeds, or a root session's execution ends as `interrupted` or `failed`
- **THEN** no finalize reminder is sent

#### Scenario: OpenCode plugin entry
- **WHEN** `opencode.json` lacks the hook runtime's plugin entry
- **THEN** the agent-file check fails

### Requirement: End-to-end verification and ship condition
A change that replaces the engine, a trigger kind or the host wiring SHALL be accepted in a fresh real session of each
of Claude Code and OpenCode, on the finished implementation:

1. every hooked rule arrives at one of its moments, once;
2. a gated command is denied once and its retry passes;
3. a push is denied without the proof, passes with it, and is denied again after a new commit;
4. a ticked task and a turn end run the verify gate;
5. a stop after apply is blocked once by the finalize reminder, and the second stop passes;
6. an edit under `.agents/harness/` is denied;
7. with the hooks disabled, the pointer block is in the main context.

The pull request MUST state each outcome with the tool and its version, and MUST name every outcome that could not be
verified. When a behaviour does not work in one tool, implementation MUST stop and the owner MUST decide whether that
tool is pointer-only or the change is held.

#### Scenario: Behaviour fails in one tool
- **WHEN** OpenCode does not deny a push without the proof
- **THEN** implementation stops and the owner is asked before any further task

#### Scenario: Evidence recorded
- **WHEN** the change is finalized
- **THEN** the pull request names the Claude Code and OpenCode versions and the result of every outcome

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

### Requirement: Pre-push rule triggers
`.agents/hooked-rules/repo-pre-push-checks.md` SHALL be delivered at `openspec instructions finalize`, SHALL gate
`git push` with a regex of the same form as the `git commit` gate (`git`, then anything up to a shell operator, then
the word `push`), SHALL declare `requires: ["verify-task-end-pass"]`, and SHALL exempt ref-deletion pushes (`--delete`,
`-d`, and a `:<ref>` or `+:<ref>` refspec). A gated push MUST be denied with the rule's text and the failing proof on
every try, until the proof holds. The proof holds when the verify gate's `task-end` level passed, its record names HEAD,
the checkout is clean, and the branch, the merge base with `origin/master`, the gate settings, and the content and time
stamps of the files are those of the pass (capability `affected-node-verification`, "The push check runs on a clean
checkout").

**Text.** The rule MUST tell the agent, in this order: commit everything first; run
`node .agents/harness/verify-gate/cli.mjs run task-end` in the background and wait for it; not to edit, commit, push or
end the turn while it runs; fix every `FAIL` and unexpected `NOT RUN`; then push. It MUST say that
`python3 -I scripts/verify.py` and its `--branch` form are for checking by hand and do not open the gate, and that CI
runs every test. It MUST NOT tell the agent to run node checks by hand.

#### Scenario: Push without delivery
- **WHEN** an agent that has not received the rule and has no pass for HEAD runs a gated push
- **THEN** the call is denied with the rule text

#### Scenario: Push without a pass is denied every time
- **WHEN** `task-end` never passed, the checkout is clean, and an agent of either host runs `git push origin feature` twice
- **THEN** both calls are denied with the rule text and `verify-task-end-pass: no task-end pass`

#### Scenario: Push during finalize
- **WHEN** `openspec instructions finalize` succeeded in the context, a `task-end` pass exists for HEAD, and the agent then runs `git push`
- **THEN** the push is not denied

#### Scenario: Task-gate pass allows the push
- **WHEN** the agent commits everything, `run task-end` passes, and the agent runs `git push origin feature`
- **THEN** the push is not denied

#### Scenario: Fast level alone
- **WHEN** only the `turn-end` level passed for HEAD
- **THEN** the push is denied

#### Scenario: Pass made stale by a commit
- **WHEN** the agent commits after the pass and runs `git push`, with no gate run in between
- **THEN** the push is denied with `HEAD changed`

#### Scenario: Branch or base moved
- **WHEN** a pass exists for HEAD, and then a new branch is created at the same HEAD, or `origin/master` moves so that the merge base changes
- **THEN** the push is denied with `verification inputs changed`, until `run task-end` passes again

#### Scenario: Dirty checkout
- **WHEN** a pass exists for HEAD and the checkout has a modified or an untracked file
- **THEN** the push is denied with `dirty checkout`

#### Scenario: Push forms
- **WHEN** no pass exists
- **THEN** a table-driven test shows that `git push origin --delete feat`, `git push --delete origin feat`, `git push -d origin feat`, `git push origin -d feat`, `git push origin :feat`, `git push origin +:feat` and `git push origin :a :b` pass, and that the 17 gated forms of the test are denied, among them `git push`, `git push --tags`, `git -C dir push origin x`, `git push origin feat :old`, `git push origin feat && git branch -d tmp`, `git push origin feat # --delete` and `git push origin feat -o -d`

#### Scenario: Out-of-scope forms
- **WHEN** the call is `bash -c "git push origin feat"` or `"git" push`
- **THEN** it is not gated, and a test records both as accepted forms

#### Scenario: Rule names the task gate
- **WHEN** `.agents/hooked-rules/repo-pre-push-checks.md` is read
- **THEN** its pointer and body name `node .agents/harness/verify-gate/cli.mjs run task-end`, and the body keeps the commit-first and background instructions

### Requirement: Harness copies are read-only
The shipped rule `harness-read-only` SHALL deny every edit-tool call on a file under `.agents/harness/`, with the rule's
text. A tool's own `install` and `update` MUST keep working.

#### Scenario: Edit of a copy
- **WHEN** an agent uses its edit tool on `.agents/harness/lock.json`
- **THEN** the call is denied, every time

#### Scenario: Settings stay editable
- **WHEN** an agent edits `.agents/harness.json` or a file in `.agents/hooked-rules/`
- **THEN** the call is not denied by this rule

### Requirement: Hook documentation
`docs/hook-delivered-rules.md` SHALL describe, for veles only and with links to the tools' skills for the rest: how to
add a rule and regenerate the pointer block; the moments and gates of veles's rules; the push proof; the finalize
reminder; the guard that denies a second writable helper agent and its deny texts; the forms that are out of scope; the
cases in which the runtime or the engine lets a call pass unchecked; that sessions restart after a change of the wiring;
and the verified tools and versions.

`docs/AGENTS.md` MUST keep a short hook-delivered rules section: where a rule lives, the pointer command, the 40-line cap
of the root, and the link. `docs/opencode-rules.md` MUST warn that `.claude/settings.json`, `opencode.json` and
`.agents/harness/` can make an agent tool run code, and `CONTRIBUTING.md` MUST link the warning.

#### Scenario: Push passes unchecked
- **WHEN** a reader looks up why a push went through without a proof
- **THEN** the page lists the cases: an engine copy that differs from its lock or loads too slowly, an invalid rule file, an unreadable settings file, an out-of-scope form and a push from a plain terminal

#### Scenario: Second helper agent denied
- **WHEN** a reader looks up the denial of a second helper agent
- **THEN** the page says which agents count as writers, which are free, and to wait for the running one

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
