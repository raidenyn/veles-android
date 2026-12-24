## MODIFIED Requirements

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
