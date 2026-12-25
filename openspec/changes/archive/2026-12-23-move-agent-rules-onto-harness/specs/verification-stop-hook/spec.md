## REMOVED Requirements

### Requirement: The hook runs the active checkout's verifier

**Reason**: The `--hook` mode is deleted. The harness verify gate runs the checks at a turn end and owns its messages and limits.

**Migration**: "The verify gate has two levels" replaces it, and keeps that the active linked worktree is the one that is checked. The launcher, its host argument and its silent exit for an old worktree have no successor in veles.

### Requirement: Hook output contract

**Reason**: The `--hook` mode is deleted. The harness verify gate runs the checks at a turn end and owns its messages and limits.

**Migration**: None. The gate blocks a turn end with the output of the failed command; see the skill `agent-harness-verify-gate`.

### Requirement: Blocking and the per-problem bound

**Reason**: The `--hook` mode is deleted. The harness verify gate runs the checks at a turn end and owns its messages and limits.

**Migration**: The gate gives at most three blocks for the same failure.

### Requirement: Per-session backstop and deadline

**Reason**: The `--hook` mode is deleted. The harness verify gate runs the checks at a turn end and owns its messages and limits.

**Migration**: The file `<git common dir>/veles-verify/hook-state.json` is dead and can be deleted. The gate blocks at most 10 times in a session, where the old hook stopped after 5. The limits of the two levels are in "The verify gate has two levels".

### Requirement: Real-session acceptance

**Reason**: It described the acceptance of the deleted hook.

**Migration**: Capability `hooked-rule-delivery`, "End-to-end verification and ship condition".

## MODIFIED Requirements

### Requirement: Remembered passes
After a node passes in the task gate, the verifier SHALL record a fingerprint of everything that decided the result:
the resolved base commit, the planned argv lists and working directories, the node's table entry with its producers and requirements, the
effective environment (an allowlist of build-affecting variables, the machine config, each required tool's resolved
path and version output, `android/local.properties`; every planned reusable command and producer MUST declare
every tool it invokes as a requirement, or declare `"reuse": false`), the content and mode of every path that can select the node,
the declared inputs walked on the filesystem (large ignored trees by device, inode, mode, size and status-change
time; Gradle's effective user home for `./gradlew` commands), and the content of every generated output a planned
command consumed, captured right before it ran. The `turn-end` command MUST skip a node whose recomputed fingerprint
matches, after re-probing its requirements, and report it as `PASS (remembered)` in its output and in
`build/verify/last-run.json`. A record MUST be written only when the
source side of the fingerprint is the same before and after the run, and MUST be deleted on the node's `FAIL` or
`NOT RUN`. A node with a `"reuse": false` command or producer among its planned steps, disagreeing generated snapshots or a link inside a generated
output MUST NOT be recorded. `verify.py` run by hand and the push check MUST never read a remembered-pass record; `--branch` MUST never write one.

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

#### Scenario: Run by hand
- **WHEN** a node has a matching record and `python3 -I scripts/verify.py` runs by hand
- **THEN** the node's commands run

### Requirement: Timeouts, process groups and contention
Every command, producer, resolver and version probe SHALL run in its own process group, cut off at the earlier of
its step limit and, when the run has a deadline, 45 seconds before it (the reserve for termination and the report),
then terminated (`SIGTERM`, a 10-second grace, `SIGKILL`) and reported as `timeout`, with what finished, what
was cut off and that command's tail. Running groups MUST be recorded
in `build/verify/running.json`; the next process to obtain the run lock MUST be the only one to terminate a dead
run's recorded groups, and MUST confirm each is gone before planning, else treat the run as contention.

`scripts/verify_gate.py` MUST wait for a run lock held by another live run, for at most half of its budget, MUST read the
tree again after the wait, and MUST exit 2 when the lock is still held, never report a pass. It MUST NOT wait for an
orphan that cannot be stopped.

#### Scenario: Command exceeds the budget
- **WHEN** a test is still running 45 seconds before the run deadline
- **THEN** its process group is terminated, and the command fails naming the timed-out step, the steps that finished and those not reached

#### Scenario: Orphan from a killed run
- **WHEN** a run was killed while its Gradle client was still running, and the next run starts
- **THEN** the new run terminates that recorded group and confirms it is gone before running anything

#### Scenario: Concurrent run
- **WHEN** a manual `verify.py --branch` holds the run lock and the agent ends its turn
- **THEN** the gate's command waits for it, and after half of its budget exits 2 with "verification already running"

### Requirement: Documented known limits
`docs/verify.md` SHALL list the accepted known limits, each with its workaround (run `--branch`, or delete
`build/verify/` and the generated output): a Gradle home redirected through a Java option is not followed; a deadline
that expires outside a running command reports the affected work as `no hit` or `not reached`; a producer whose build
tool does not track an input can leave a stale output; a separate clone is verified only by its own hooks; a killed run's
process groups live until the next run's orphan cleanup; a turn end during a `task-end` run waits
for it; and neither level sees a change of an ignored file, such as an installed dependency or a generated package, for
which the workaround is a run of `python3 -I scripts/verify.py` by hand. It MUST say
that a change of the content or of a tracked file's time stamp during a gate run discards that run's result.

#### Scenario: Limits listed
- **WHEN** `docs/verify.md` is read
- **THEN** it lists each of these limits with its workaround

## ADDED Requirements

### Requirement: The verify gate has two levels
The verify gate of the agent harness SHALL be configured with two levels in `.agents/harness.json`, and a test MUST pin
its section exactly:

- **`turn-end`**, 1,740 seconds, one command `python3 -I scripts/verify_gate.py`. The hooks run it for a ticked task in
  `openspec/changes/*/tasks.md` and at every turn end.
- **`task-end`**, 3,600 seconds, adds `python3 -I scripts/verify_gate.py --push`, which waits for the first command. No
  hook runs it. An agent or a person starts it with `node .agents/harness/verify-gate/cli.mjs run task-end`.

The gate starts a command only when something changed since that command's last pass: the content or the time stamp of
a tracked or an untracked, not ignored file, the branch, the merge base or the gate settings. It does not see a change of an ignored file.

A failure MUST block the turn end of an agent that edited files in the session, while none of its subagents runs. The
gate stops blocking after 3 blocks for one failure and after 10 in a session. In the other cases it gives a notice.

An edit alone MUST NOT start a check. Without an argument the script MUST run the task gate in the active checkout, with
remembered passes and under a deadline of the level's limit less 60 seconds, on a clean and on a dirty tree. `--push` is
defined by the capability `affected-node-verification`. A run that its deadline cut short MUST fail. The script MUST
read the limits from the settings and MUST exit 2 on an unknown argument.

#### Scenario: Failure at a turn end
- **WHEN** the agent edited an extension file in this session, the file has a lint error, no subagent runs, and the agent ends its turn for the first time
- **THEN** the turn end is blocked with the failing step, its tail, the re-run command and the log path

#### Scenario: Session without edits
- **WHEN** a fresh session that edited nothing ends its turn in a checkout with a failing check
- **THEN** the turn end is not blocked, and a notice names the failure

#### Scenario: Only an ignored file changed
- **WHEN** both levels passed and then only a file under `web-extension/node_modules/` changes
- **THEN** the gate starts no command and an existing push proof stays valid

#### Scenario: Ticked task
- **WHEN** the agent ticks a task in a change's `tasks.md`
- **THEN** the `turn-end` level runs and its failure is added to the tool result

#### Scenario: Edit alone
- **WHEN** the agent edits a Python file and does not end its turn
- **THEN** no check runs

#### Scenario: Session moved into a linked worktree
- **WHEN** the session started in the main checkout and its `cwd` is now a linked worktree at a different revision
- **THEN** the worktree's own `scripts/verify_gate.py` runs against the worktree's changes and table

#### Scenario: Run cut short
- **WHEN** the deadline ends the run before every step ran and no step failed
- **THEN** the command exits 2 and says to run it again
