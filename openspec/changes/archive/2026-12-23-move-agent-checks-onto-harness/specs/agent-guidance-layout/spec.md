## MODIFIED Requirements

### Requirement: The agent-file check enforces the layout
The agent-file check SHALL be the pair of commands `node .agents/harness/instruction-files/cli.mjs lint` and
`python3 docs/checks/check_agent_files.py --root .`. Both run in the `docs` node in CI and as `check` entries of that
node in `scripts/verify-commands.json`, and "the agent-file check fails" in any capability means that one of them fails.
Together they MUST fail on each machine-enforceable invariant of this capability and of `openspec-skills-delivery`, and
each invariant MUST have exactly one owner.

**`instruction-files lint`**, an agent harness tool configured only by the `instruction-files` section of
`.agents/harness.json`, owns:

- the 40-line cap on the root and every tracked nested `AGENTS.md`;
- the start-at-root notice in every `AGENTS.md`, and the `## Rules` section of every nested one;
- the required node files and their agreement with the root node map;
- the legacy files and directories, and any `CLAUDE.md`;
- rule naming, the flat directory, size (24,000 bytes, and 4,096 bytes for `repo-*` rules), key set, per-kind
  frontmatter, scope patterns, and the listing of each rule by its scope's `AGENTS.md`;
- the three always-on `repo-*` rules, and the rules that moved to `.agents/hooked-rules/`;
- the `.claude/rules` link, one link per skill, and no entry in `.claude/skills/` without a skill.

**`docs/checks/check_agent_files.py`**, a standard-library Python script, owns:

- that `.claude/settings.json` is a regular file;
- the agreement of the `openspec-*` skills with the list in `docs/openspec-skills.md`;
- the `opencode.json` allow-list, and the `opencode-rules` mention in the root `AGENTS.md` and `CONTRIBUTING.md`;
- CODEOWNERS coverage;
- that every tracked nested `AGENTS.md` that the `docs` node does not already own exclusively (all except
  `docs/AGENTS.md` and `native-bridge/AGENTS.md`) has its `global-overrides` entry in `.github/components.json`, and
  that `scripts/verify-commands.json` has its entry selecting exactly `docs` and `tooling`;
- the command-table duplicate check of the `affected-node-verification` capability, in the sibling module
  `docs/checks/verify_table.py`;
- the `.agents/hooked-rules/` file format (through the parser imported from `scripts/agent_rules.py`), body size, regex
  validity, stop-predicate and proof names, and the `requires`/`exempt` constraints; pointer-block freshness; the
  delivery budget of the `hooked-rule-delivery` capability;
- the Claude Code hook wiring in `.claude/settings.json`, as the `hooked-rule-delivery` capability defines it. That the
  engine never emits an `allow` decision is tested through the engine's own output and the host verification.

The check MUST NOT be expected to verify behaviour in the three tools, content preservation, or generated-skill content,
which verification and review cover. It MUST scan tracked and untracked-but-not-ignored files so that a nested
`CLAUDE.md` is caught while ignored build and vendor trees are not.

**Tests.** Every enforced invariant, except the Windows warning for a link that is a text file (the tool's upstream suite
covers it, because the lint takes no platform option), MUST have a positive and a negative test: those of the lint in `scripts/tests/`,
run against the real settings, and those of the script in `docs/checks/`. The line-cap tests MUST cover the root and a
nested file at 40 and 41 lines, and the size tests MUST cover each cap at its boundary (the cap passes, the cap plus one
byte fails) and assert a single finding. Because an empty settings section passes the tools' own checks, a test in
`docs/checks/` MUST pin the exact values of the `instruction-files` and `commits` sections and MUST fail when the node
folders in the settings differ from the script's node list.

#### Scenario: Negative tests
- **WHEN** the tests of the lint's settings and of the script run
- **THEN** there is a failing case for each enforced invariant, including: a nested `CLAUDE.md`, a reappearing `.claude/commands/`, a missing node file, an unlisted nested `AGENTS.md`, an over-long root file, an over-long nested file, a rule in a subdirectory, an unknown frontmatter key, a `repo-*` rule with `globs`, mismatched `globs` and `paths`, a rule not listed by its node, an unpinned or extra plugin in `opencode.json`, a `repo-*` rule over 4,096 bytes, missing CODEOWNERS coverage (including for each of the procedure doc, `docs/agent-guidance.md`, `docs/openspec-workflow.md`, `docs/opencode-rules.md`, `openspec/config.yaml` and `openspec/schemas/`), a missing start-at-root notice, a nested `AGENTS.md` without a `global-overrides` entry, a wrong symlink, a symlinked `.claude/settings.json`, a skill without its link, a missing documented skill, an invalid hooked rule (unknown key, duplicate key, `[]` list, bad regex, no trigger, a body over 4,096 bytes), a stale pointer block, a missing Claude Code hook (the `Stop` hook included), a wired `SubagentStop` hook, a wrong hook matcher or command, a missing timeout, an unknown stop predicate, a trigger over the delivery budget, a moved rule left in `.agents/rules/`, a missing local OpenCode plugin entry, a plugin range repeated in `docs/AGENTS.md`, `docs/agent-guidance.md` or `docs/opencode-rules.md`, missing CODEOWNERS coverage of `/scripts/agent_rules.py` or `/scripts/opencode-hooked-rules/`, a `Stop` entry without the verify command or with a third command, a missing or wrong `scripts/verify-commands.json` override, each duplicate-check finding, an unknown proof name, `requires` without `gates`, `exempt` without `requires`, and a leftover `doc` or `excluded` key in the table

#### Scenario: Clean tree
- **WHEN** the check runs on the migrated tree
- **THEN** it passes with no line-count finding

#### Scenario: Settings loosened
- **WHEN** a change raises a cap, drops a notice, a node folder or a rule from the `instruction-files` section, or empties it
- **THEN** the test that pins the section fails

#### Scenario: AGENTS.md-only edit
- **WHEN** a pull request changes only `rust/AGENTS.md`
- **THEN** the `docs` node runs both commands of the check, and `tooling` does not run for it
