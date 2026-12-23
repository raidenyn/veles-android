## REMOVED Requirements

### Requirement: A complete branch run writes a branch pass

**Reason**: The rule engine takes proofs only from harness tools. The verify gate records the pass for HEAD.

**Migration**: Run `node .agents/harness/verify-gate/cli.mjs run task-end` before a push. A bare `verify.py` or `--branch` run no longer opens the push gate, and a failing one no longer cancels an earlier proof. `build/verify/branch-pass.json` is dead.

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: The push check runs on a clean checkout
`python3 -I scripts/verify_gate.py --push` SHALL be the command that the push proof stands on. It MUST refuse a checkout
with a staged, modified or untracked file: exit 2 at once, start no check, and say to commit or remove the changes.
Otherwise it MUST run the task gate for the diff against the merge base with `origin/master`, without reading remembered
passes, and exit with that gate's result.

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
- **WHEN** every affected node has a remembered pass and the push check runs
- **THEN** the nodes' commands run

#### Scenario: Skipped tests
- **WHEN** every planned step passes and the plan also reports a test as `NOT RUN (branch gate only: ...)` or `tests: none related`
- **THEN** the command exits 0

#### Scenario: Tree changes during the wait
- **WHEN** the run lock is held, a file is edited during the wait, and the lock is then released
- **THEN** the push check refuses the checkout

#### Scenario: Message-only amend
- **WHEN** a proof exists, only the commit message is amended, and `run task-end` runs again
- **THEN** no check starts and the proof names the new HEAD
