## Why

veles delivers its hooked rules with its own engine: 2,200 lines of Python, an OpenCode plugin and a test suite twice
that size. The shared agent harness now ships the same engine, and veles already runs the harness hook runtime beside
its own, so two hooks answer every tool call. The push gate and an unused turn-end hook add two more private parts.
Every improvement is made twice, and the Superspec fork and the project conductor, the next two steps of the agreed
migration, build on the harness engine. This change replaces the private engine and its push proof. It is the second of
four pull requests, merged in order.

## What Changes

**Rule engine**
- From: `scripts/agent_rules.py` and `scripts/opencode-hooked-rules/`, wired beside the hook runtime.
- To: the harness tools `rule-engine` 0.1.0, `hooked-rules` 0.19.0 and `superspec-guards` 0.1.0. The hook runtime is the
  only hook entry on both hosts.
- Reason: one maintained engine, and the base of the next two pull requests.
- Impact: the six rules keep their files, moments and gates. The `opsx:` skill names are dropped; OpenSpec 2 has no such
  skills. **Open agent sessions must be restarted.** A session that still holds the old Claude Code hooks calls a deleted
  script, and Claude Code treats that failure as a refusal of every shell call. **Commands inside a
  quoted string, such as `bash -c "git push"`, are no longer gated**; the migration table did not know this loss, so the
  owner confirms it before coding starts. In return, quoted text, comments and heredocs that mention a command are no
  longer denied.

**Push gate**
- From: a push needs the record a complete `verify.py` run writes (`scripts/branch_pass.py`).
- To: a push needs the verify gate's proof `verify-task-end-pass`. Its command is
  `node .agents/harness/verify-gate/cli.mjs run task-end`, run after the commit on a clean checkout. The 24 push
  forms tested today keep their verdict.
- Reason: the harness engine takes proofs only from harness tools.
- Impact: **a bare `verify.py` or `verify.py --branch` run no longer opens the push gate**, and a failed one no longer
  cancels an earlier proof. Both commands stay. The new command runs in the background, may run the affected checks
  twice and stops after 3,600 seconds.

**Verify gate**
- From: one command with a lint after each edit.
- To: two levels. `turn-end` runs the task gate with remembered passes at a ticked task and a turn end. `task-end` adds
  the push check: a clean checkout and a task gate without remembered passes.
- Reason: the push proof exists only in the two-level form.
- Impact: **the lint after each edit goes away**; errors show at a ticked task or a turn end.

**New denials**
- An edit of `.agents/harness/` is denied by the shipped rule `harness-read-only`.
- **While a helper agent that can write runs, a second one or a review is denied** in the same session, and while a
  review runs, a writer is. A `general-purpose` reviewer counts as a writer. A `claude -p` started with a trailing `&` is
  always denied. This comes with `superspec-guards`, which also carries the finalize reminder, and has no switch. Search
  agents and agents in their own worktree are free. The owner confirms this before coding starts.

**Removed**
- `verify.py --hook` and its session state; nothing runs it since the verify gate arrived.
- The checks and tests that guard only the old engine. The 9,000-byte delivery limit is enforced by the engine at run
  time; a test keeps today's moments under it.
- The branch of `pr-title` that judged pull requests with an older base by the former Python validator.

**CI**
- `tooling / unit-tests` also runs `check` of the three new tools and the tests of veles's rules. `docs / agent-files`
  checks the rule files and the pointer block. An edit of a rule file selects both nodes.

This change implements the rows marked 2 of the migration table in the proposal of the archived change
`move-agent-checks-onto-harness`. The rows marked 3 and 4 stay for the next pull requests.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `hooked-rule-delivery`: the harness tools own the rule format, delivery, gates, state and host adapters; the
  capability keeps what veles configures and guarantees: its rules, moments, push forms, reminder and wiring.
- `verification-stop-hook`: the capability describes the two-level verify gate and remembered passes; the requirements
  of the `--hook` mode are removed.
- `affected-node-verification`: `verify.py` has no `--hook` mode and writes no branch pass; the push check refuses a
  dirty checkout.
- `agent-guidance-layout`: the split of the agent-file check, the plugin allow-list and the CODEOWNERS list follow the
  new files.
- `ci-pipeline`: the scenario about the rule engine's files goes away; `docs / agent-files` checks the rules and the
  pointer block; an edit of a rule file also runs `tooling`.
- `commit-conventions`: `pr-title` has no branch for older bases; the type guide's moments lose `opsx:apply`.
- `superspec-closeout`: the requirement "The closeout rule is hook-delivered and guards the stop" names the harness tool
  as the owner of the reminder and no longer cites the old end-to-end outcomes.

## Impact

- **Code**: `.agents/harness/`, `.agents/harness.json`, `.agents/hooked-rules/`, `.claude/settings.json`,
  `opencode.json`, `scripts/verify.py`, `scripts/verify_gate.py`, `docs/checks/check_agent_files.py`. Deleted:
  `scripts/agent_rules.py`, `scripts/branch_pass.py`, `scripts/opencode-hooked-rules/`.
- **Tests**: `scripts/tests/`, `docs/checks/test_check_agent_files.py`, `verify/test/workflow-contracts.test.mjs`.
- **CI**: `check-tooling.yml`, `check-docs.yml`, `pr-title.yml`. The names of the required checks do not change.
- **Maps**: `.github/components.json`, `.github/CODEOWNERS`, `scripts/verify-commands.json`.
- **Docs**: `AGENTS.md`, `CONTRIBUTING.md`, `docs/verify.md`, `docs/hook-delivered-rules.md` and the pages that name the
  old engine.
- **Dependencies**: none beyond the copied tools.
- **Contributors**: agent hooks need Node 24 or newer, as the verify gate already does. Pushing from a plain terminal is
  not gated, as today.
- **Product code**: none. No release component changes version.
