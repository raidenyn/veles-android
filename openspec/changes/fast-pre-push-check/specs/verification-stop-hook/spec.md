## MODIFIED Requirements

### Requirement: Remembered passes
After a node passes in the task gate, the verifier SHALL record a fingerprint of everything that decided the result:
the resolved base commit, the planned argv lists and working directories, the node's table entry with its producers and requirements, the
effective environment (an allowlist of build-affecting variables, the machine config, each required tool's resolved
path and version output, `android/local.properties`; every planned reusable command and producer MUST declare
every tool it invokes as a requirement, or declare `"reuse": false`), the content and mode of every path that can select the node
and, for a changed path, whether git tracks it,
the declared inputs walked on the filesystem (large ignored trees by device, inode, mode, size and status-change
time; Gradle's effective user home for `./gradlew` commands), and the content of every generated output a planned
command consumed, captured right before it ran. Both commands of the verify gate MUST skip a node whose recomputed fingerprint
matches, after re-probing its requirements, and report it as `PASS (remembered)` in its output and in
`build/verify/last-run.json`. A record MUST be written only when the
source side of the fingerprint is the same before and after the run, and MUST be deleted on the node's `FAIL` or
`NOT RUN`. A node with a `"reuse": false` command or producer among its planned steps, disagreeing generated snapshots or a link inside a generated
output MUST NOT be recorded. `verify.py` run by hand MUST never read a remembered-pass record; `--branch` MUST never write one.

#### Scenario: Unchanged node is skipped
- **WHEN** the extension passed at the last turn end, another node changed, and nothing that decided the extension's result changed
- **THEN** the next turn end runs none of the extension's commands and records `web-extension: PASS (remembered)` in `build/verify/last-run.json`

#### Scenario: Base changed
- **WHEN** the extension passed, then the base commit changes while the selected paths, plan and inputs stay the same
- **THEN** the next turn end runs the extension's commands again

#### Scenario: Generated package replaced in place
- **WHEN** the extension passed and `web-extension/rust-wasm/pkg/` was then replaced with different bytes
- **THEN** the next run of `scripts/verify_gate.py` runs the extension's commands again

#### Scenario: Installed dependency edited
- **WHEN** a file under `web-extension/node_modules/` was edited after the last pass
- **THEN** the next run of `scripts/verify_gate.py` runs the extension's commands again

#### Scenario: Edit during the run
- **WHEN** a selecting file of a node changes while that node's commands run and they pass
- **THEN** no record is written for the node

#### Scenario: Untracked file committed
- **WHEN** a node passed while a new file that selects it was untracked, and the file is then committed unchanged
- **THEN** the next run of `scripts/verify_gate.py` runs the node's commands again

#### Scenario: File of another node edited
- **WHEN** the `tooling` node passed and then only `android/scripts/check-raw-log.sh`, which its tests run and its entry declares, changes
- **THEN** the next run of `scripts/verify_gate.py` runs the tooling commands again

#### Scenario: Run by hand
- **WHEN** a node has a matching record and `python3 -I scripts/verify.py` runs by hand
- **THEN** the node's commands run

### Requirement: Documented known limits
`docs/verify.md` SHALL list the accepted known limits, each with its workaround (run `--branch`, or delete
`build/verify/` and the generated output): a Gradle home redirected through a Java option is not followed; a deadline
that expires outside a running command reports the affected work as `no hit` or `not reached`; a producer whose build
tool does not track an input can leave a stale output; a separate clone is verified only by its own hooks; a killed run's
process groups live until the next run's orphan cleanup; a turn end during a `task-end` run waits
for it; a remembered pass does not see a change of another node's file that a command reads without declaring it; and neither level sees a change of an ignored file, such as an installed dependency or a generated package, for
which the workaround is a run of `python3 -I scripts/verify.py` by hand. It MUST say
that a change of the content or of a tracked file's time stamp during a gate run discards that run's result.

#### Scenario: Limits listed
- **WHEN** `docs/verify.md` is read
- **THEN** it lists each of these limits with its workaround
