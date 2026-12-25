# affected-node-verification Specification

## Purpose
Run a change's own checks locally: select the affected nodes from the component map, plan each node's checks and related tests with generated outputs produced first, probe the machine's tools and report with actionable fixes, keep the command table in sync with the node docs, and share one machine tool config across worktrees. The result classification (PASS, FAIL and NOT RUN) is shared by the task gate, the branch gate and the verify gate's commands. This capability also defines the push check, whose pass on a clean checkout opens the push gate.

## Requirements

### Requirement: One verify command with two gates
The repository SHALL provide `scripts/verify.py`, a standard-library Python 3.8 script run as
`python3 -I scripts/verify.py`, that selects the affected nodes and runs their commands. With no gate flag it
MUST run the **task gate**: each selected node's `check` commands plus only the tests related to the changed
files. With `--branch` it MUST run the **branch gate**: each selected node's `check` commands plus all of its
`test` commands. Neither gate may run a `device` or `platform` command; such commands MUST be reported as expected
`NOT RUN`, and a changed file with no related test MUST be reported as a `tests: none related` note. It MUST NOT offer a mode that runs nodes the selection did not
select. It MUST accept `--base <sha>`, `--list` (alias `--dry-run`), `config set <key> <value>`
and `config show`, and no hook mode. A run by hand MUST NOT write a proof for the push gate.

#### Scenario: Task gate narrows tests
- **WHEN** a branch changes `scripts/components.py` and the default mode runs
- **THEN** the `tooling` node runs its checks and only the tests mapped to `components.py`, not the whole `scripts/tests` suite

#### Scenario: Branch gate runs every Linux test
- **WHEN** the same branch runs `verify.py --branch`
- **THEN** the `tooling` node runs all of its `test` commands

#### Scenario: Device test outside both gates
- **WHEN** the `android` node is selected in either gate
- **THEN** `connectedDebugAndroidTest` does not run and the node shows it as `NOT RUN (device test; real-device rule)` without changing the exit code

#### Scenario: Dry run
- **WHEN** `verify.py --list` runs on a branch whose selection succeeds
- **THEN** it prints each selected node with its reason, every planned step's argv and working directory and the notes, runs no probe, producer or command other than list-only target resolvers, shows `targets unresolved: <reason>` for a resolver that could not run, and exits 0

#### Scenario: Dry run with a selection error
- **WHEN** `verify.py --list` runs and the base cannot be resolved
- **THEN** it exits 2 with the fix and prints no plan

#### Scenario: Former hook mode
- **WHEN** `verify.py --hook claude` runs
- **THEN** it exits 2 with a usage error

### Requirement: Selection follows the component map and the working tree
The command SHALL select nodes by applying `components.owner_nodes` from `scripts/components.py` to the union of
the paths changed between the base and `HEAD`, the staged paths, the unstaged paths and the untracked paths that
are not ignored, read NUL-delimited without rename detection, so that a move counts its old and new path and a
deleted path counts. The base MUST default to `git merge-base origin/master HEAD`. A global path MUST select every
node, an exact `global-overrides` entry MUST win over path ownership, and each selected node MUST be reported with a
file that selected it. An unusable base, a failed git read and a path the map does not account for MUST be
selection errors with the fix (`git fetch origin master` or `--base <sha>`; "add it to .github/components.json").
Only-unowned and empty change sets MUST be reported as such, never as a node pass. `scripts/components.py changed`
MUST NOT change.

#### Scenario: Uncommitted edit selects its node
- **WHEN** the only change is an unstaged edit to `web-extension/src/background.ts`
- **THEN** `web-extension`, `protocol` and `supply-chain` are selected, each naming that file

#### Scenario: Rust selects Android
- **WHEN** the branch changes `rust/veles-crypto/src/lib.rs`
- **THEN** `android` is selected and its line says it was selected by that file

#### Scenario: Moved file counts both sides
- **WHEN** a file is moved from `web-extension/src/` to `native-bridge/host/src/`
- **THEN** the nodes of both paths are selected

#### Scenario: Unaccounted path
- **WHEN** a changed path is not owned, global or unowned in the component map
- **THEN** the command exits 2 naming the path and the fix, and runs nothing

#### Scenario: Nothing changed
- **WHEN** no path differs from the base
- **THEN** it prints `verify: nothing changed against <base>`, prints no node line and exits 0

### Requirement: One command table
The node commands SHALL live in `scripts/verify-commands.json`, strict JSON, with one entry per node of the
component map. Each command MUST have an id, a kind (`check`, `test`, `device` or `platform`), a working directory
inside the repository, an argv list run without a shell, its requirements,
and either its declared `inputs` or `"reuse": false`; `platform` commands MUST name their platforms and CI job.
A command that executes any test MUST be a `test`, except that a test needing a device or emulator MUST be a
`device` command and a step that runs only on macOS or Windows MUST be a `platform` command. A slow check that CI runs MAY be a `test`
without `related`, which leaves it to the branch gate and CI: Android lint, the release hook guard and the
supply-chain check are such commands. Shared producers of generated outputs and named requirements
MUST be declared once and referenced by id. A command of the task gate whose result is known to depend on a file that the
component map does not give to its node MUST declare that file in its `inputs`; an undeclared one is a documented known limit. A command or producer MUST NOT carry a `doc` field and a node MUST NOT carry
an `excluded` list: the table is the single source of the commands it runs, and the verifier MUST reject either key as
a table error naming it. The verifier MUST refuse to run with an invalid table, naming the
problem. The initial table MUST cover, in the branch gate, every Linux-runnable test that CI runs for a node,
including the extension's `npm run test:bundle` and `npm run test:browser` and the native host's Python
build-contract suite; every CI step the gates leave out MUST be listed in
`docs/verify.md` under "CI only" with its reason.

#### Scenario: Mixed Gradle task is a test
- **WHEN** the table classifies `./gradlew bridgeTest`, which depends on Rust format and lint tasks
- **THEN** it is a `test`, and `bridgeInstall bridgeFormat bridgeLint bridgeTypecheck` are `check` entries split from the same documented line

#### Scenario: Slow check left to CI
- **WHEN** the `android` node is selected in the task gate
- **THEN** `lintDebug` and `:app:releaseHookGuard` do not run and the node lists `NOT RUN (branch gate only: ...)` for each, while `verify.py --branch` runs both

#### Scenario: Extension branch inventory
- **WHEN** `verify.py --branch --list` runs with `web-extension` selected
- **THEN** the plan includes the unit, bundle and browser suites, and immediately before each of the bundle and browser suites it lists `rust.wasm` then `web-extension.build`

#### Scenario: Missing reuse declaration
- **WHEN** a command declares neither `inputs` nor `"reuse": false`
- **THEN** the verifier exits 2 naming the command

#### Scenario: Stale doc field
- **WHEN** a command or producer carries `doc`, or a node carries `excluded`
- **THEN** the verifier exits 2 naming the entry and the field

### Requirement: Related tests are resolved before running
In the task gate, a `test` with a `related` strategy SHALL be narrowed by resolving an explicit list of existing
test targets for the changed files, intersecting it with the strategy's `within` allowlist when given, and running
only those targets as separate argv items. The strategies MUST be `name-map` (source to test name, a changed test
being its own target, Android targets read from existing test files as fully qualified class names), `self`,
`crate` (the documented Gradle test task of each changed crate) and `files-arg` (a list-only resolver that never
runs tests). A resolver that cannot complete in a real run MUST make that test an unexpected `NOT RUN` with the resolver's error,
never a `none related` note. An empty target list MUST be a `tests: none related (<files>)` note under the node, not a run and not a
change to the node's result. Deleted paths MUST select nodes but MUST NOT be targets. A `test` without `related`
MUST run only in the branch gate.

#### Scenario: Changed test runs itself
- **WHEN** only `scripts/tests/test_components.py` changed
- **THEN** the task gate runs that test file and no other test of the node

#### Scenario: Android source with a test
- **WHEN** `android/app/src/main/.../RegexMessageHandler.kt` changed and `RegexMessageHandlerTest.kt` exists
- **THEN** the task gate runs `testDebugUnitTest --tests <package>.RegexMessageHandlerTest` from `android/`

#### Scenario: No related test
- **WHEN** only `web-extension/eslint.config.js` changed
- **THEN** the extension's checks run, its tests do not, and the node lists `tests: none related (web-extension/eslint.config.js)`

#### Scenario: Allowlist excludes branch-only suites
- **WHEN** a changed source file is imported by a bundle test that `npm test` does not name
- **THEN** that bundle test is not a task-gate target

### Requirement: Generated outputs are never stale
A command that requires a generated output SHALL have that output's whole producer chain (for example `rust.wasm`
then `web-extension.build`) run immediately before it, every time it runs, including before each of several
consumers in one run, and the producer's own build tool MUST decide whether to rebuild. Commands that need no generated
output MUST run before any producer. A producer's `FAIL` MUST make the node `FAIL` and its consumers not run, and a
producer's `NOT RUN` MUST make its consumers not run and the node `NOT RUN` unless another step of the node failed,
while steps that do not need its output still run. A node's result MUST be `FAIL` when any of its steps failed or
timed out, else `NOT RUN` when any was unexpectedly not run, and its details MUST keep every unexpected `NOT RUN`. After the producer succeeds the output MUST exist, else the consumer is `NOT RUN` with the fix.

#### Scenario: Formatting does not wait on WASM
- **WHEN** the Rust toolchain is missing and the extension is selected
- **THEN** the extension's format and lint checks run, `rust.wasm` is `NOT RUN` with its fix, and typecheck and the tests that need the package do not run

#### Scenario: Producer failure
- **WHEN** `./gradlew rustWasm` fails with a compile error while the extension is selected
- **THEN** the extension is `FAIL` naming `rust.wasm`, its format and lint checks still ran, and typecheck and the tests that need the package did not run

#### Scenario: Mixed failure and skip
- **WHEN** the `android` node's detekt check is `NOT RUN` because no JDK 21 is found, and its raw-`Log` guard check, which needs no JDK, then fails
- **THEN** the node is `FAIL`, its details still list the detekt check as `NOT RUN` with its fix, and the command exits 1

#### Scenario: Rebuilt between consumers
- **WHEN** the unit suite rebuilds `web-extension/dist/` and the bundle suite runs next in `--branch`
- **THEN** `web-extension.build` runs again immediately before the bundle suite

### Requirement: Requirements are probed and teach the fix
Before a step runs, the command SHALL probe that step's requirements under the step's effective environment,
using the resolver the table names (`java-home`, `android-sdk`, `android-ndk`, `path-tool`, `rustup-toolchain`,
`playwright-chromium`), which MUST resolve the tool the build itself would use. A failed requirement MUST make the
step an unexpected `NOT RUN`. For a tool, the message MUST state what is required and where it is pinned, what was
found, the candidates found on the machine, the exact fix (a `config set` command when one candidate matches and
the tool has a config key) and, when several match, to ask the user which one the project uses. For a missing path
or generated output, the message MUST name the path and the requirement's fix text. Environment failures a command reports itself, matched
by its declared exit codes or output patterns, MUST be `NOT RUN` with the matching fix.

#### Scenario: JDK unset
- **WHEN** `JAVA_HOME` is unset, no JDK 21 is on `PATH`, and `/usr/lib/jvm/java-21-openjdk-amd64` holds 21.0.12
- **THEN** `android` is `NOT RUN` naming `.java-version`, that candidate and `python3 -I scripts/verify.py config set java_home /usr/lib/jvm/java-21-openjdk-amd64`

#### Scenario: Supply-chain pin reported by the script
- **WHEN** `verify/verify-supply-chain.sh` exits 2 because the npm version differs from its pin
- **THEN** the step is `NOT RUN` with the declared fix, not `FAIL`

### Requirement: Machine tool config shared by every worktree
Tool paths SHALL be read from `<git-common-dir>/veles-verify/tools.json` (keys `java_home`, `android_sdk`,
`android_ndk`, `path_prepend`), applied only to the commands the verifier runs. The file MUST be written only by
`verify.py config set`, which validates the value against the repository's pins before saving, and read back by
`config show`. Without the file the inherited environment MUST be used. The verifier MUST NOT write
`android/local.properties`, and MUST warn under the `android` node and in `config show` when its `sdk.dir` differs
from the effective SDK.

#### Scenario: Shared across worktrees
- **WHEN** `config set java_home <path>` runs in a linked worktree
- **THEN** the main checkout and every other linked worktree resolve the same value

#### Scenario: Wrong version refused
- **WHEN** `config set java_home` names a JDK 17
- **THEN** nothing is saved and the command exits 2 naming `.java-version`

### Requirement: Compact output, logs and exit codes
The command SHALL print one line per selected node — `PASS`, `FAIL` or `NOT RUN (<reason>)` — with notes under it;
a selected node with no step that ran and no unexpected result MUST be `NOT RUN (nothing planned: <why>)`, never
`PASS`;
and for a failure the failing step, the exact re-run command with its working directory, the last 60 lines of its
output (each at most 300 characters) and the log path. The whole summary MUST be at most 8 KiB: when the details
do not fit, every node keeps its status line, the failure details that do not fit are dropped, and a line points to
`build/verify/last-run.json`. It MUST stop a node at its
first failing command and continue with other nodes. It MUST write one log per step under
`build/verify/runs/<run-id>/`, keep the newest 10 runs, and write `build/verify/last-run.json`. It MUST exit 1 when a
step failed or timed out; else 2 for a usage or selection error, an unexpected `NOT RUN` or a contended run; else 0.
A second run while one holds `build/verify/lock` MUST exit 2 at once.

#### Scenario: Failure summary
- **WHEN** `npm run lint` fails with 500 short lines of output and no other node fails
- **THEN** the summary shows its last 60 lines, `cd web-extension && npm run lint` and the log path, and the command exits 1

#### Scenario: Nothing planned is not a pass
- **WHEN** the `protocol` node is selected in the task gate and has no check and no related test for the changed files
- **THEN** it shows `protocol: NOT RUN (nothing planned: …)` and the exit code is unaffected

#### Scenario: Summary overflow
- **WHEN** three nodes fail with long tails that together exceed 8 KiB
- **THEN** every selected node's status line is printed, the summary is at most 8 KiB, and it points to `build/verify/last-run.json`

#### Scenario: Missing tool exit
- **WHEN** every planned step passes except one whose tool is missing
- **THEN** the command exits 2, never 0

#### Scenario: Unit tests inject time and processes
- **WHEN** `scripts/tests/test_verify.py` runs under `./gradlew scriptsTest`
- **THEN** it uses an injected clock, wait, runner and git reader, never sleeps or reads the wall clock, and covers selection, plans, strategies, exit codes, truncation and the config

### Requirement: The table cannot drift from the docs
The agent-file check SHALL run a check from the sibling module `docs/checks/verify_table.py`, within the offline
guard (which allows `shlex`), whose findings state the fix. It MUST fail on the table's structural problems —
duplicate or unknown ids, unresolved requirement or producer references, unknown kinds, a `doc` or `excluded` key,
and a command or producer with neither `inputs` nor `"reuse": false` — and when the table's nodes differ from the
component map's. It MUST also fail when any shell fenced block of a node's `AGENTS.md`, or of a node rule that file
lists, documents a command the verifier runs as a `check` or `test`: a line whose argv and working directory
equal those of a `check` or `test` entry of any node, or a task-only `./gradlew` line every task of which is a task of
`check` or `test` entries with the same working directory; Gradle option arguments that start with `-` and take no
value (for example `-q` or `--offline`) are ignored when comparing task-only lines. A line with any other argument
(for example `--tests "<class>"`) is a targeted line and MUST pass, and so MUST `device`, `platform` and producer
commands and lines the table does not hold. The check MUST NOT require any documented line to be in the table. Only
shell fenced blocks are read; a block's working directory is the repository root unless a preceding "Run from
`<dir>`" sentence of its section names another, and a `cd` line changes it for the following lines.

#### Scenario: Doc repeats a check
- **WHEN** `android/AGENTS.md` documents `./gradlew spotlessCheck detekt lintDebug` under "Run from `android/`" and each task is a `check` or `test` entry run from `android/`
- **THEN** the agent-file check fails with "`./gradlew spotlessCheck detekt lintDebug` is run by verify.py (&lt;entry ids>); remove it from the doc"

#### Scenario: Targeted line allowed
- **WHEN** `android/AGENTS.md` documents `./gradlew testDebugUnitTest --tests "me.nagaev.veles.otp.handlers.RegexMessageHandlerTest"`
- **THEN** the check passes, although `./gradlew testDebugUnitTest` is a `test` entry

#### Scenario: Build and producer lines allowed
- **WHEN** `rust/AGENTS.md` documents `./gradlew rustWasm` (a producer) and `./gradlew rustJni` (not in the table)
- **THEN** the check passes

#### Scenario: Documented command missing from the table
- **WHEN** `web-extension/AGENTS.md` documents `npm run test:e2e` and the table has no entry for it
- **THEN** the check passes: a documented line no longer needs a table entry or an exclusion

#### Scenario: Wrong working directory
- **WHEN** the table runs `./gradlew testDebugUnitTest` only from `android/` and a doc documents it with the repository root as its working directory
- **THEN** the line is not a duplicate and the check passes

#### Scenario: Excluded setup line
- **WHEN** `scripts/AGENTS.md` documents `./gradlew installGitCliff` and the table neither runs nor excludes it
- **THEN** the check passes

### Requirement: The push check runs on a clean checkout
`python3 -I scripts/verify_gate.py --push` SHALL be the command that the push proof stands on. It MUST refuse a checkout
with a staged, modified or untracked file: exit 2 at once, start no check, and say to commit or remove the changes.
Otherwise it MUST run the task gate for the diff against the merge base with `origin/master`, reusing remembered
passes that still match, and exit with that gate's result.

The refusal is needed because the verify gate records the content a command passed on and accepts a later commit with
the same content, while some checks read only tracked files.

The command MUST stop at its own deadline: the `task-end` limit less the `turn-end` limit less 60 seconds. A run cut
short, a contended run and an unexpected `NOT RUN` MUST fail.

#### Scenario: Clean checkout
- **WHEN** the checkout is clean and every planned step passes
- **THEN** the command exits 0, and `run task-end` leaves the proof for HEAD

#### Scenario: Untracked file
- **WHEN** a new file is not committed and `run task-end` runs
- **THEN** the push check exits 2 without starting a check, and after the commit the next `run task-end` runs it

#### Scenario: Remembered pass is not enough
- **WHEN** a node passed while a new file that selects it was untracked, the file is then committed, and the push check runs
- **THEN** the node's commands run

#### Scenario: Remembered pass is reused
- **WHEN** an affected node has a remembered pass that still matches and the push check runs on a clean checkout
- **THEN** the node's commands do not run and it is reported as `PASS (remembered)`

#### Scenario: Skipped tests
- **WHEN** every planned step passes and the plan also reports a test as `NOT RUN (branch gate only: ...)` or `tests: none related`
- **THEN** the command exits 0

#### Scenario: Tree changes during the wait
- **WHEN** the run lock is held, a file is edited during the wait, and the lock is then released
- **THEN** the push check refuses the checkout

#### Scenario: Message-only amend
- **WHEN** a proof exists, only the commit message is amended, and `run task-end` runs again
- **THEN** no check starts and the proof names the new HEAD
