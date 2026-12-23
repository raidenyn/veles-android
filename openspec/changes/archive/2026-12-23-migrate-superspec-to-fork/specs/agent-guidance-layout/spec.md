## MODIFIED Requirements

### Requirement: One AGENTS.md per node and platform folder
Each of `android/`, `web-extension/`, `rust/`, `protocol/`, `native-bridge/`, `native-bridge/host/`, `native-bridge/installer/`, `native-bridge/installer/macos/`, `native-bridge/installer/windows/`, `verify/`, `scripts/` and `docs/` SHALL contain an `AGENTS.md` holding that scope's purpose, commands, constraints, links to the `docs/` page(s) that hold its architecture and procedures, its `## Rules` section, the start-at-root notice this capability requires, any content another capability pins to that file (the short hook-delivered-rules section in `docs/AGENTS.md`), and the tokens a CI gate requires (for example the host task and artifact names in `native-bridge/host/AGENTS.md`). It MUST NOT hold other narrative, and MUST NOT exceed 40 lines. Its commands MUST be only those the verifier does not run as a `check` or `test` (build, release, device, platform, producer and targeted lines); a command the verifier runs MUST NOT be repeated there or in a rule it lists (capability `affected-node-verification`, The table cannot drift from the docs). `rust/AGENTS.md` and `protocol/AGENTS.md` MUST state that Android CI also runs for their changes. `native-bridge/AGENTS.md` MUST hold only scaffold content and state that Tauri is not the approved production path.

#### Scenario: Android-only content
- **WHEN** an agent reads the guidance for `web-extension/`
- **THEN** it contains no Android architecture, signing or Gradle lint instruction

#### Scenario: Android lint rule
- **WHEN** an agent works under `android/`
- **THEN** `android/AGENTS.md` lists no lint rule and documents neither `./gradlew spotlessCheck detekt lintDebug` nor the source-guard scripts; those remain `check` commands of the `android` node in `scripts/verify-commands.json`, so both gates run them, and `.agents/rules/android-lint-before-push.md` does not exist

#### Scenario: Raw Log guard keeps its behaviour
- **WHEN** `android/scripts/check-raw-log.sh` runs from the repository root
- **THEN** it scans the Kotlin sources of both `android/app/src/main` and `android/app/src/debug`, ignores `LogSink.kt`, prints the same `::error::` lines, exits 0 on a clean scan and exits 1 on a fully-qualified `android.util.Log` reference, a wildcard `android.util` import or a bare `Log.d/w/e/i/v` call, and `verify/test/workflow-contracts.test.mjs` pins the workflow's invocation, its repository-root working directory and that scan scope

#### Scenario: Shared Rust change
- **WHEN** an agent edits `rust/` or `protocol/`
- **THEN** their `AGENTS.md` tells it that Android CI also runs for the change, names no Android lint rule, and the verifier selects the `android` node for it

#### Scenario: Node map and files agree
- **WHEN** a tracked nested `AGENTS.md` is missing from the root node map, or the map lists a file that does not exist
- **THEN** the agent-file check fails and names it

#### Scenario: Nested line cap
- **WHEN** a tracked nested `AGENTS.md` has 41 lines
- **THEN** the agent-file check fails and names it; exactly 40 lines passes

### Requirement: Rules live in .agents/rules, scoped by path
The repository SHALL keep every always-on and path-scoped rule as one concern per file in a single flat directory `.agents/rules/` (no subdirectories), named `<scope>-<topic>.md` where `<scope>` is `repo` or a node or platform id, each at most 24,000 bytes and each `repo-*` rule at most 4,096 bytes (the always-on context budget; the target is 2 KB), with frontmatter keys limited to `trigger`, `globs` and `paths`. A `repo-*` rule MUST have frontmatter `trigger: always_on` and MUST NOT have `globs` or `paths`. A node rule MUST have `trigger: glob`, `globs` and `paths` as identical, non-empty YAML lists of patterns under the scope's folder (`android/**`, `web-extension/**`, `rust/**`, `protocol/**`, `native-bridge/**`, `native-bridge/host/**`, `native-bridge/installer/**`, `native-bridge/installer/macos/**`, `native-bridge/installer/windows/**`, `verify/**`, `scripts/**`, `docs/**` for the scopes of the same names; no brace expansion and no `..` path segment), so that an agent loads it only after reading or editing a file in a listed folder. A rule consumed by several sibling nodes MUST be named for their narrowest common parent scope and list only the exact consuming patterns (for example `native-bridge-<topic>.md` with `native-bridge/installer/macos/**` and `native-bridge/host/**`), so an unrelated sibling such as `native-bridge/installer/windows/**` does not load it. Hook-delivered rules are not rules of this directory: they live in `.agents/hooked-rules/` as the `hooked-rule-delivery` capability defines, and the size, key and frontmatter requirements of this requirement apply only to `.agents/rules/`. The always-on `repo-*` rules in `.agents/rules/` MUST be exactly three: no time-based unit tests (no sleeps or wall-clock dependence, inject a clock) (`repo-no-time-based-tests.md`); tracker intake and board status (`repo-tracker-intake.md`); and never regenerate, replace or commit signing keys, with details left to the node files (`repo-signing-keys.md`). The root `AGENTS.md` MUST list all three. Four `repo-*` rules and one `superspec-*` rule are hook-delivered rules in `.agents/hooked-rules/` (capability `hooked-rule-delivery`): the commit types (`repo-commit-types.md`); before pushing, a pass of the verify gate's `task-end` level for HEAD, which the push gate requires, without platform specifics (`repo-pre-push-checks.md`); real-environment testing (`repo-real-device-testing.md`, capability `real-device-testing`); what the default branch adds to the ship flow (`repo-ship-flow.md`, capability `superspec-workflow`); and the reminder of the superspec workflow (`superspec-reminder.md`). The scope `superspec` MUST NOT be used in `.agents/rules/`. The tracker-intake rule and the ship rule MUST state only non-negotiable steps and MUST send the agent to the named section of `docs/superspec-workflow.md` before it acts on tracked work; the tracker-intake rule MUST open with that instruction. A node rule MUST NOT repeat a command the verifier runs, and `.agents/rules/android-lint-before-push.md` MUST NOT exist. `scripts-verify-commands.md` MUST carry the guidance for editing `scripts/verify-commands.json`, scoped to that file only, and point to `docs/verify.md`. Each node `AGENTS.md` MUST list its rule files. `.claude/rules` MUST be a symlink to `.agents/rules`.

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
- **WHEN** the root `AGENTS.md` omits the always-on tracker-intake rule or another of the three always-on `repo-*` rules, the pointer block lacks a line for the ship rule or the reminder, or `.agents/rules/` holds a `repo-*` rule other than those three
- **THEN** the agent-file check fails and names the rule

#### Scenario: Moved rule left behind
- **WHEN** `.agents/rules/repo-real-device-testing.md` or `.agents/rules/repo-pre-push-checks.md` exists
- **THEN** the agent-file check fails, because the rule lives in `.agents/hooked-rules/`

#### Scenario: Procedure pointer
- **WHEN** the tracker-intake rule lacks the instruction to read its sections of `docs/superspec-workflow.md` at its opening, or the ship rule does not name *Tracked work in the ship flow*
- **THEN** the plan's verification (a grep for these texts) fails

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
`opencode.json` SHALL contain only the keys `$schema` and `plugins`, and `plugins` SHALL contain exactly two entries: the agent harness hook runtime's local plugin `./.agents/harness/hook-runtime/opencode`, and the package `opencode-rules` constrained to the supported range `>=2.0.0 <3` (a caret or inequality range that admits no version below 2.0.0 or at 3.0.0 and above), never `latest`, `*`, an exact pin, or any range crossing the major bound, with `additionalRuleDirectories` containing `.agents/rules`. The root `AGENTS.md` and `CONTRIBUTING.md` MUST state that OpenCode users need the `opencode-rules` plugin at the range pinned in `opencode.json` for scoped rules to be delivered, without repeating the range. `docs/AGENTS.md` MUST state the same requirement in one sentence and link `docs/opencode-rules.md`, which MUST hold the install, update and untrusted-checkout guidance without repeating the range. The qualified plugin range and OpenCode version MUST be recorded where the system-level qualification keeps them; the plugin's installation, package-integrity and transitive-dependency policy and per-version regression tests are outside this change. A `.github/CODEOWNERS` entry MUST name an owner for `opencode.json`, `.claude/`, `.mcp.json` when present, `.agents/`, `**/AGENTS.md`, `/docs/superspec-workflow.md`, `/docs/agent-guidance.md`, `/docs/openspec-workflow.md`, `/docs/opencode-rules.md`, `/openspec/config.yaml`, `/openspec/decision-policy.md` and `/openspec/schemas/` (the instruction files agents follow and the code their tools run automatically; the entries for `/docs/superspec-workflow.md`, `/docs/agent-guidance.md`, `/docs/openspec-workflow.md`, `/docs/opencode-rules.md`, `/openspec/config.yaml`, `/openspec/decision-policy.md` and `/openspec/schemas/` MUST name the same owner as the existing agent-guidance entries, which review checks and the agent-file check does not), and contributor guidance MUST tell reviewers not to launch agents in an untrusted PR checkout, or to disable project configuration, before reading those files. If the plugin cannot be used, the root `AGENTS.md` and the node files MUST still make the rule files discoverable.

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
- **WHEN** `.github/CODEOWNERS` lacks an entry for `opencode.json`, `.claude/`, `.agents/`, `**/AGENTS.md`, `/docs/superspec-workflow.md`, `/docs/agent-guidance.md`, `/docs/openspec-workflow.md`, `/docs/opencode-rules.md`, `/openspec/config.yaml`, `/openspec/decision-policy.md` or `/openspec/schemas/`
- **THEN** the agent-file check fails

#### Scenario: Plugin unavailable
- **WHEN** OpenCode starts with the plugin unavailable (offline with an empty plugin cache, an install failure or the plugin disabled)
- **THEN** OpenCode still starts, scoped rules are not delivered, and an agent can still find them through the root `AGENTS.md` and the node files' read-the-rule instructions, which the verification record shows

### Requirement: The procedure doc exists and the rules cite real sections
`docs/superspec-workflow.md` SHALL exist and have the headings *Next task*, *tracker.md* and *Tracked work in the ship flow*, and MUST NOT describe a step that the superspec schema owns. It MUST name no model and no concrete project, and its opening paragraph MUST name the two rules that cite it, tracker intake in `.agents/rules/` and the ship rule in `.agents/hooked-rules/`, by their current paths. The tracker-intake rule MUST cite *Next task* and *tracker.md*, and both rules MUST cite *Tracked work in the ship flow*; every section a rule or the `github-project` skill cites MUST exist.

#### Scenario: Cited section missing
- **WHEN** a rule or the `github-project` skill cites a section that `docs/superspec-workflow.md` does not have
- **THEN** the plan's verification (a grep over the rules and the doc's headings) fails

#### Scenario: Doc names a model
- **WHEN** `docs/superspec-workflow.md` names a model or a concrete project
- **THEN** the plan's verification fails
