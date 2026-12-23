## MODIFIED Requirements

### Requirement: Rules live in .agents/rules, scoped by path
The repository SHALL keep every always-on and path-scoped rule as one concern per file in a single flat directory `.agents/rules/` (no subdirectories), named `<scope>-<topic>.md` where `<scope>` is `repo` or a node or platform id, each at most 24,000 bytes and each `repo-*` rule at most 4,096 bytes (the always-on context budget; the target is 2 KB), with frontmatter keys limited to `trigger`, `globs` and `paths`. A `repo-*` rule MUST have frontmatter `trigger: always_on` and MUST NOT have `globs` or `paths`. A node rule MUST have `trigger: glob`, `globs` and `paths` as identical, non-empty YAML lists of patterns under the scope's folder (`android/**`, `web-extension/**`, `rust/**`, `protocol/**`, `native-bridge/**`, `native-bridge/host/**`, `native-bridge/installer/**`, `native-bridge/installer/macos/**`, `native-bridge/installer/windows/**`, `verify/**`, `scripts/**`, `docs/**` for the scopes of the same names; no brace expansion and no `..` path segment), so that an agent loads it only after reading or editing a file in a listed folder. A rule consumed by several sibling nodes MUST be named for their narrowest common parent scope and list only the exact consuming patterns (for example `native-bridge-<topic>.md` with `native-bridge/installer/macos/**` and `native-bridge/host/**`), so an unrelated sibling such as `native-bridge/installer/windows/**` does not load it. Hook-delivered rules are not rules of this directory: they live in `.agents/hooked-rules/` as the `hooked-rule-delivery` capability defines, and the size, key and frontmatter requirements of this requirement apply only to `.agents/rules/`. The always-on `repo-*` rules in `.agents/rules/` MUST be exactly three: no time-based unit tests (no sleeps or wall-clock dependence, inject a clock) (`repo-no-time-based-tests.md`); tracker intake and board status (`repo-tracker-intake.md`); and never regenerate, replace or commit signing keys, with details left to the node files (`repo-signing-keys.md`). The root `AGENTS.md` MUST list all three. Five `repo-*` rules are hook-delivered rules in `.agents/hooked-rules/` (capability `hooked-rule-delivery`), next to `repo-commit-types.md`: before pushing, a pass of the verify gate's `task-end` level for HEAD, which the push gate requires, without platform specifics (`repo-pre-push-checks.md`); real-environment testing (`repo-real-device-testing.md`, capability `real-device-testing`); and three rules for the superspec workflow, one concern each: the reviewer roster (`repo-review-models.md`), the review gate and apply stop (`repo-superspec-review-gate.md`) and the closeout (`repo-superspec-closeout.md`). The four superspec workflow rules (those three and tracker intake) MUST each state only non-negotiable steps and, where they have procedure detail, MUST open with an instruction to read the named section of `docs/superspec-workflow.md` before acting; the closeout rule MAY put its apply-to-finalize lead paragraph (capability `superspec-closeout`) before that instruction. A node rule MUST NOT repeat a command the verifier runs, and `.agents/rules/android-lint-before-push.md` MUST NOT exist. `scripts-verify-commands.md` MUST carry the guidance for editing `scripts/verify-commands.json`, scoped to that file only, and point to `docs/verify.md`. Each node `AGENTS.md` MUST list its rule files. `.claude/rules` MUST be a symlink to `.agents/rules`.

#### Scenario: Repo-wide rule frontmatter
- **WHEN** a `repo-*` rule in `.agents/rules/` lacks `trigger: always_on` or has `globs` or `paths`, or any rule in `.agents/rules/` is over 24,000 bytes, a `repo-*` rule there is over 4,096 bytes, or any rule is in a subdirectory of `.agents/rules/`
- **THEN** the agent-file check fails

#### Scenario: Repo rule size budget
- **WHEN** a `repo-*` rule in `.agents/rules/` is exactly 4,096 bytes
- **THEN** the agent-file check passes, and at 4,097 bytes it fails and names the file

#### Scenario: Node rule size
- **WHEN** a node rule in `.agents/rules/` is exactly 24,000 bytes (well over the `repo-*` cap)
- **THEN** the agent-file check passes, and at 24,001 bytes it fails and names the file

#### Scenario: One size finding
- **WHEN** a `repo-*` rule in `.agents/rules/` is 24,001 bytes
- **THEN** the agent-file check reports one size finding for it, not two

#### Scenario: Workflow rules listed
- **WHEN** the root `AGENTS.md` omits the always-on tracker-intake rule or another of the three always-on `repo-*` rules, the pointer block lacks a line for one of the three hooked workflow rules, or `.agents/rules/` holds a `repo-*` rule other than those three
- **THEN** the agent-file check fails and names the rule

#### Scenario: Moved rule left behind
- **WHEN** `.agents/rules/repo-superspec-closeout.md`, `repo-superspec-review-gate.md`, `repo-review-models.md`, `repo-real-device-testing.md` or `repo-pre-push-checks.md` exists
- **THEN** the agent-file check fails, because the rule lives in `.agents/hooked-rules/`

#### Scenario: Procedure pointer
- **WHEN** one of the three workflow rules other than the roster (closeout and review gate in `.agents/hooked-rules/`, tracker intake in `.agents/rules/`) lacks the instruction to read its section of `docs/superspec-workflow.md` at its opening (for the closeout, right after its lead paragraph)
- **THEN** the plan's verification (a grep for that opening sentence) fails

#### Scenario: Node rule frontmatter
- **WHEN** `native-bridge-test-app-tcc.md` has `globs` and `paths` that differ, include a brace expansion, include a `..` segment, or list a pattern outside the scope's folder
- **THEN** the agent-file check fails and names the file

#### Scenario: Unknown frontmatter key
- **WHEN** a rule in `.agents/rules/` has a key other than `trigger`, `globs` or `paths` (for example `keywords`)
- **THEN** the agent-file check fails

#### Scenario: Parent scope applies in children
- **WHEN** a `native-bridge-*` rule lists `native-bridge/**`
- **THEN** it also loads inside `native-bridge/host/` and `native-bridge/installer/`, and the rule's text is written for that

#### Scenario: Multi-node rule patterns
- **WHEN** a `native-bridge-*` rule lists `native-bridge/installer/macos/**` and `native-bridge/host/**`
- **THEN** the agent-file check accepts it, and reading a file under `native-bridge/installer/windows/` does not load it

#### Scenario: Rule listed by its node
- **WHEN** a rule file exists that its scope's `AGENTS.md` does not list, or a listed rule file does not exist
- **THEN** the agent-file check fails and names it

#### Scenario: Scope matches the name
- **WHEN** a rule named `rust-*.md` is scoped to `android/**`
- **THEN** the agent-file check fails

#### Scenario: Android rule only for Android
- **WHEN** an agent has read only files under `rust/` in a session, and then reads a file under `native-bridge/host/`
- **THEN** no node rule is in its context before the second read, `native-bridge-test-app-tcc.md` is after it, and no Android rule exists to load under `android/`

#### Scenario: Repo rules always present
- **WHEN** an agent starts a session in the repository and has read no file
- **THEN** the three `repo-*` rules in `.agents/rules/` are in its context, and no file under `.agents/hooked-rules/` is

#### Scenario: Rules reach each tool
- **WHEN** each of Claude Code, OpenCode and Antigravity runs the scoping scenarios above
- **THEN** Claude Code loads rules through `.claude/rules` and `paths`, OpenCode through the pinned `opencode-rules` plugin configured in `opencode.json`, and Antigravity through `.agents/rules` with `trigger: glob`, and the verification record states how each was observed

#### Scenario: Pre-push rule has no platform detail
- **WHEN** `.agents/hooked-rules/repo-pre-push-checks.md` is read
- **THEN** it names no Gradle, Cargo or npm command, tells the agent to commit first and run `node .agents/harness/verify-gate/cli.mjs run task-end` in the background and wait for it, and holds no by-hand fallback to node checks

#### Scenario: Real-device rule listed
- **WHEN** `.agents/hooked-rules/repo-real-device-testing.md` exists and the root pointer block has no line for it
- **THEN** the agent-file check fails as a stale pointer block

#### Scenario: Conventional Commits rule moved
- **WHEN** `.agents/rules/repo-conventional-commits.md` exists, or the root `AGENTS.md` lists it among the `repo-*` rules
- **THEN** the agent-file check fails, because the commit-type rule lives at `.agents/hooked-rules/repo-commit-types.md`

#### Scenario: Command-table rule
- **WHEN** an agent reads or edits `scripts/verify-commands.json`
- **THEN** `.agents/rules/scripts-verify-commands.md` is in its context, describes the one-way duplicate check, `scripts/AGENTS.md` lists it, and it points to `docs/verify.md`; reading other files under `scripts/` does not load it

### Requirement: OpenCode scoped rules use a range-bounded, allow-listed plugin
`opencode.json` SHALL contain only the keys `$schema` and `plugins`, and `plugins` SHALL contain exactly two entries: the agent harness hook runtime's local plugin `./.agents/harness/hook-runtime/opencode`, and the package `opencode-rules` constrained to the supported range `>=2.0.0 <3` (a caret or inequality range that admits no version below 2.0.0 or at 3.0.0 and above), never `latest`, `*`, an exact pin, or any range crossing the major bound, with `additionalRuleDirectories` containing `.agents/rules`. The root `AGENTS.md` and `CONTRIBUTING.md` MUST state that OpenCode users need the `opencode-rules` plugin at the range pinned in `opencode.json` for scoped rules to be delivered, without repeating the range. `docs/AGENTS.md` MUST state the same requirement in one sentence and link `docs/opencode-rules.md`, which MUST hold the install, update and untrusted-checkout guidance without repeating the range. The qualified plugin range and OpenCode version MUST be recorded where the system-level qualification keeps them; the plugin's installation, package-integrity and transitive-dependency policy and per-version regression tests are outside this change. A `.github/CODEOWNERS` entry MUST name an owner for `opencode.json`, `.claude/`, `.mcp.json` when present, `.agents/`, `**/AGENTS.md`, `/docs/superspec-workflow.md`, `/docs/agent-guidance.md`, `/docs/openspec-workflow.md`, `/docs/opencode-rules.md`, `/openspec/config.yaml` and `/openspec/schemas/` (the instruction files agents follow and the code their tools run automatically; the entries for `/docs/superspec-workflow.md`, `/docs/agent-guidance.md`, `/docs/openspec-workflow.md`, `/docs/opencode-rules.md`, `/openspec/config.yaml` and `/openspec/schemas/` MUST name the same owner as the existing agent-guidance entries, which review checks and the agent-file check does not), and contributor guidance MUST tell reviewers not to launch agents in an untrusted PR checkout, or to disable project configuration, before reading those files. If the plugin cannot be used, the root `AGENTS.md` and the node files MUST still make the rule files discoverable.

#### Scenario: Plugin requirement documented
- **WHEN** the root `AGENTS.md` or `CONTRIBUTING.md` does not mention `opencode-rules` as an OpenCode requirement, or `docs/AGENTS.md` lacks the one-sentence statement and link, or `docs/opencode-rules.md` lacks the install, update and untrusted-checkout guidance
- **THEN** the agent-file check or review fails, and no document repeats the pinned range

#### Scenario: Supported range accepted
- **WHEN** `opencode.json` lists `opencode-rules@>=2.0.0 <3` or `opencode-rules@^2.0.0` and the hook runtime's plugin, and nothing else
- **THEN** the agent-file check passes

#### Scenario: Unpinned or out-of-range plugin
- **WHEN** `opencode.json` lists `opencode-rules@latest`, `opencode-rules@*`, an exact pin, or a range that admits a version below 2.0.0 or at 3.0.0 and above
- **THEN** the agent-file check fails

#### Scenario: Additional plugin or key
- **WHEN** `opencode.json` adds a plugin other than `opencode-rules` and the hook runtime's plugin, such as the former `./scripts/opencode-hooked-rules`, an MCP server, a command or any key other than `$schema` and `plugins`
- **THEN** the agent-file check fails

#### Scenario: Rule directory configured
- **WHEN** `opencode.json` omits `.agents/rules` from `additionalRuleDirectories`
- **THEN** the agent-file check fails

#### Scenario: Code-owner coverage
- **WHEN** `.github/CODEOWNERS` lacks an entry for `opencode.json`, `.claude/`, `.agents/`, `**/AGENTS.md`, `/docs/superspec-workflow.md`, `/docs/agent-guidance.md`, `/docs/openspec-workflow.md`, `/docs/opencode-rules.md`, `/openspec/config.yaml` or `/openspec/schemas/`
- **THEN** the agent-file check fails

#### Scenario: Plugin unavailable
- **WHEN** OpenCode starts with the plugin unavailable (offline with an empty plugin cache, an install failure or the plugin disabled)
- **THEN** OpenCode still starts, scoped rules are not delivered, and an agent can still find them through the root `AGENTS.md` and the node files' read-the-rule instructions, which the verification record shows

### Requirement: The agent-file check enforces the layout
The agent-file check SHALL be these four commands:

- `node .agents/harness/instruction-files/cli.mjs lint`;
- `node .agents/harness/rule-engine/cli.mjs check`;
- `node .agents/harness/rule-engine/cli.mjs pointers --check`;
- `python3 docs/checks/check_agent_files.py --root .`.

All of them run in the `docs` node in CI and as `check` entries of that node in `scripts/verify-commands.json`, and "the
agent-file check fails" in any capability means that one of them fails.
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

**`rule-engine check` and `pointers --check`**, commands of an agent harness tool, own the format of the files in
`.agents/hooked-rules/`, their regexes, proof and stop names, the `rule-engine` settings, and the freshness of the
pointer block.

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
- the file names of `.agents/hooked-rules/`, their scopes and the flat folder;
- the Claude Code hook wiring in `.claude/settings.json`, as the `hooked-rule-delivery` capability defines it.

The check MUST NOT be expected to verify behaviour in the three tools, content preservation, or generated-skill content,
which verification and review cover. It MUST scan tracked and untracked-but-not-ignored files so that a nested
`CLAUDE.md` is caught while ignored build and vendor trees are not.

**Tests.** Every enforced invariant, except the Windows warning for a link that is a text file (the tool's upstream suite
covers it, because the lint takes no platform option), MUST have a positive and a negative test: those of the lint in `scripts/tests/`,
run against the real settings, and those of the script in `docs/checks/`. The format rules of the rule engine are tested
upstream; veles tests its own rules (capability `hooked-rule-delivery`). The line-cap tests MUST cover the root and a
nested file at 40 and 41 lines, and the size tests MUST cover each cap at its boundary (the cap passes, the cap plus one
byte fails) and assert a single finding. Because an empty settings section passes the tools' own checks, a test in
`docs/checks/` MUST pin the exact values of the `instruction-files`, `commits`, `rule-engine` and `verify-gate` sections
and MUST fail when the node
folders in the settings differ from the script's node list.

#### Scenario: Negative tests
- **WHEN** the tests of the lint's settings and of the script run
- **THEN** there is a failing case for each enforced invariant, including: a nested `CLAUDE.md`, a reappearing `.claude/commands/`, a missing node file, an unlisted nested `AGENTS.md`, an over-long root file, an over-long nested file, a rule in a subdirectory, an unknown frontmatter key, a `repo-*` rule with `globs`, mismatched `globs` and `paths`, a rule not listed by its node, an unpinned or extra plugin in `opencode.json`, a `repo-*` rule over 4,096 bytes, missing CODEOWNERS coverage (including for each of the procedure doc, `docs/agent-guidance.md`, `docs/openspec-workflow.md`, `docs/opencode-rules.md`, `openspec/config.yaml` and `openspec/schemas/`), a missing start-at-root notice, a nested `AGENTS.md` without a `global-overrides` entry, a wrong symlink, a symlinked `.claude/settings.json`, a skill without its link, a missing documented skill, a hooked rule with a bad scope or in a subfolder, a stale pointer block, a missing Claude Code hook, a second hook entry or command, a hook matcher, a wrong command or timeout, a moved rule left in `.agents/rules/`, a missing OpenCode plugin entry of the hook runtime, a plugin range repeated in `docs/AGENTS.md`, `docs/agent-guidance.md` or `docs/opencode-rules.md`, a missing or wrong `scripts/verify-commands.json` override, each duplicate-check finding, and a leftover `doc` or `excluded` key in the table

#### Scenario: Clean tree
- **WHEN** the check runs on the migrated tree
- **THEN** it passes with no line-count finding

#### Scenario: Settings loosened
- **WHEN** a change raises a cap, drops a notice, a node folder or a rule from the `instruction-files` section, or empties it
- **THEN** the test that pins the section fails

#### Scenario: AGENTS.md-only edit
- **WHEN** a pull request changes only `rust/AGENTS.md`
- **THEN** the `docs` node runs all commands of the check, and `tooling` does not run for it
