## MODIFIED Requirements

### Requirement: One AGENTS.md per node and platform folder
Each of `android/`, `web-extension/`, `rust/`, `protocol/`, `native-bridge/`, `native-bridge/host/`, `native-bridge/installer/`, `native-bridge/installer/macos/`, `native-bridge/installer/windows/`, `verify/`, `scripts/` and `docs/` SHALL contain an `AGENTS.md` holding that scope's purpose, commands, constraints, links to the `docs/` page(s) that hold its architecture and procedures, its `## Rules` section, the start-at-root notice this capability requires, any content another capability pins to that file (the short hook-delivered-rules section in `docs/AGENTS.md`), and the tokens a CI gate requires (for example the host task and artifact names in `native-bridge/host/AGENTS.md`). It MUST NOT hold other narrative, and MUST NOT exceed 40 lines. Its commands MUST be only those the verifier does not run as a `check` or `test` (build, release, device, platform, producer and targeted lines); a command the verifier runs MUST NOT be repeated there or in a rule it lists (capability `affected-node-verification`, The table cannot drift from the docs). `rust/AGENTS.md` and `protocol/AGENTS.md` MUST state that Android CI also runs for their changes. `native-bridge/AGENTS.md` MUST hold only scaffold content and state that Tauri is not the approved production path.

#### Scenario: Android-only content
- **WHEN** an agent reads the guidance for `web-extension/`
- **THEN** it contains no Android architecture, signing or Gradle lint instruction

#### Scenario: Android lint rule
- **WHEN** an agent works under `android/`
- **THEN** `android/AGENTS.md` lists no lint rule and documents neither `./gradlew spotlessCheck detekt lintDebug` nor the source-guard scripts; those remain commands of the `android` node in `scripts/verify-commands.json` (both gates run them, except `lintDebug`, which the branch gate and CI run), and `.agents/rules/android-lint-before-push.md` does not exist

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
