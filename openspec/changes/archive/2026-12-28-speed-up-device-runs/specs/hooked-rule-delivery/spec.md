## MODIFIED Requirements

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
