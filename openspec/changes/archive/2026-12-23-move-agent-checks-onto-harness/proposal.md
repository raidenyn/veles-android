## Why

veles maintains its own Conventional Commits validator and a 2,000-line check of its agent files. The shared agent
harness now ships tools for both, and veles already runs two harness tools in versions that are far behind. Keeping
private copies means every improvement is made twice and the later steps of the migration (rule engine, Superspec
fork, project conductor) have no current base to build on. This change updates the installed tools and moves the two
checks onto the harness without changing a limit or a rule. It is the first of four pull requests, merged in order.

## What Changes

**Installed harness tools**
- From: `hook-runtime` 0.1.3 and `verify-gate` 0.2.2.
- To: `hook-runtime` 0.11.0 and `verify-gate` 0.9.1, plus `commits` 0.2.0 and `instruction-files` 0.1.1. CI runs each
  tool's `check`.
- Reason: a current base for the rest of the migration; a hand-edited copy must fail.
- Impact: non-breaking. `PreToolUse` of the runtime gets a 30-second timeout instead of 10. Open agent sessions need a
  restart. Accepted only after a live run of the gate on an edit, a ticked task and a turn end.

**Commit message checks**
- From: `scripts/commitlint.py` (Python) in the git hook, `pr-title` and `commit-guard`.
- To: `.agents/harness/commits/cli.mjs lint` in all three, with the same types, scope pattern, 100-character header,
  blank second line and `!` rule. `scripts/commitlint.py` is deleted.
- Reason: one maintained validator.
- Impact: **the local commit hook needs Node 24 or newer instead of Python 3.8.** Without it the hook fails with a
  message naming the requirement. `pr-title` no longer falls back to a validator from the pull request's head; while the
  base commit lacks the new tool it uses that commit's `scripts/commitlint.py`.

**Agent-file check**
- From: `docs/checks/check_agent_files.py` checks everything.
- To: `instruction-files lint` checks the line caps, notices, node files, node map, legacy files, rule files and
  `.claude/` links. `check_agent_files.py` keeps the checks that only veles needs and those of its present rule engine.
- Reason: the generic half is maintained in the harness.
- Impact: `docs / agent-files` and the local docs checks need Node 24. Every
  seeded violation of today's groups is still caught; the one known difference is that the old line count also split on
  form feeds and Unicode line separators, which no file here uses.

### The agreed migration table

The owner approved this table for the whole migration. "PR" says which pull request carries the row.

| Today | Decision | Loss or change | PR |
|---|---|---|---|
| `hook-runtime` 0.1.3, `verify-gate` 0.2.2 | Update to 0.11.0 and 0.9.1 | none found in static checks; a live run is part of acceptance | 1 |
| `scripts/commitlint.py`, the commit-message hook, `pr-title`, `commit-guard` | Replace with `commits` | the hook accepts an empty message, a leading blank line and text below a scissors line; CI still judges the whole message, but no longer treats a lone CR as a line end and no longer skips `#` lines | 1 |
| `check_agent_files.py`, generic part | Replace with `instruction-files` | none in 46 seeded violations; form feeds and Unicode line separators no longer count as line ends | 1 |
| `check_agent_files.py`, veles-only part | Keep: component-map overrides, verify table, `opencode.json`, CODEOWNERS, plugin mentions, documented skill list, `.claude/settings.json` as a regular file | none | 1 |
| `.agents/rules/`, `opencode-rules`, the gitleaks pre-commit scan | Keep | none | – |
| no telemetry | Available per machine; the repository holds no endpoint and no address | none | 1 |
| `scripts/verify.py`, `scripts/verify_gate.py` | Keep; remove `verify.py --hook`; two-level gate | the edit-time lint goes away with the two-level form | 2 |
| `scripts/branch_pass.py` | Replace with the gate's task-end proof as the push proof | needs a clean tree at the exact commit | 2 |
| `scripts/agent_rules.py`, `scripts/opencode-hooked-rules/`, the five hook entries | Replace with `rule-engine` | the `opsx:` skill names are dropped | 2 |
| Push rule | Replace the engine, keep veles's gate and exempt patterns | none (24 of 24 cases match) | 2 |
| Commit-types rule, real-device rule | Keep as repository rules | none | 2 |
| `check_agent_files.py`, old-engine checks | Drop; `rule-engine check` and `pointers --check` | the 9,000-byte delivery budget is enforced only at run time | 2 |
| Closeout, review-gate and review-models rules | Replace with the fork's schema, decision policy and finalize skill; the rest stays as reminders | no preset question, no two-reviewer preset; the fork's auto-merge is accepted | 3 |
| Superspec v5 with local edits | Migrate to the fork | the owner sees the dropped diff first | 3 |
| `scripts/project_flow.py`, its workflow, skill and tracker-intake rule | Retire when the conductor is activated | the conductor becomes the only writer of Status; the owner moves tasks to Ready | 4 |

Rows of later pull requests are recorded here so that nothing is dropped silently; this change implements only the
rows marked 1.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `commit-conventions`: the shared validator is the harness `commits` tool, whose hook mode is more lenient than its CI
  mode for git-generated, empty and scissored messages; the hook needs Node instead of Python;
  `pr-title` never runs a validator from the pull request's head.
- `agent-guidance-layout`: the agent-file check is the pair `instruction-files lint` and `check_agent_files.py`, with a
  stated owner for each invariant; CI and the local verify gate run both.
- `ci-pipeline`: `docs / agent-files` also runs the instruction-file lint on a pinned Node; `tooling / unit-tests` runs
  `check` of every installed harness tool.
- `hooked-rule-delivery`: the runtime's `PreToolUse` timeout is 30 seconds.

## Impact

- **Code**: `.agents/harness/`, `.agents/harness.json`, `.claude/settings.json`, `.githooks/commit-msg`,
  `docs/checks/check_agent_files.py`, `scripts/verify-commands.json`; `scripts/commitlint.py` is deleted.
- **CI**: `pr-title.yml`, `ci.yml` (`commit-guard`), `check-docs.yml`, `check-tooling.yml`. The names of the required
  checks do not change.
- **Tests**: `scripts/tests/`, `docs/checks/test_check_agent_files.py`, `verify/test/workflow-contracts.test.mjs`.
- **Docs**: the pages and rules that name the validator or describe the agent-file check.
- **Contributors**: Node 24 or newer must be on `PATH` to commit with the hook installed.
- **Dependencies**: none beyond the copied tools; no `package.json` at the root.
- **Product code**: none. No release component changes version.
