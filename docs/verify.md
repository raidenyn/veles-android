# verify.py: affected-node checks

`scripts/verify.py` runs the checks and tests of the nodes a change affects, then reports one line
per selected node. The commands, their requirements and their related-test rules live in
`scripts/verify-commands.json`; this page is the reference for that table and for the verify gate
that runs the verifier from the Claude Code and OpenCode hooks.

Read `.agents/rules/scripts-verify-commands.md` before editing the table.

## The two gates

- **Task gate** (`python3 -I scripts/verify.py`, the default): runs every selected node's `check`
  commands and, for each `test` command with a related-test strategy, only the tests related to the
  changed files. It is the fast signal, and what both levels of the verify gate run.
- **Branch gate** (`python3 -I scripts/verify.py --branch`): runs every selected node's checks and
  all of its tests. It is the optional full local run; CI runs every test in its own jobs.

Neither run by hand opens the push gate; the `task-end` level does ("The verify gate" below).

Both gates select the same nodes: the changed paths against `git merge-base origin/master HEAD`
(override with `--base <sha>`), mapped through `.github/components.json`. A path no node owns
selects nothing; an unaccounted path is a selection error naming `.github/components.json`.
`--list` (or `--dry-run`) prints the selection and the plan without running a probe or a command
(the list-only target resolvers are the exception). The task gate reuses a remembered pass
only when the verify gate runs it; a run by hand and the branch gate never do.

Exit codes: `1` for a `FAIL` or a timeout, `2` for usage, a selection error, a contended run or an
unexpected `NOT RUN`, else `0`. A run with no changed path prints
`verify: nothing changed against <base>`; only unowned paths print
`verify: only unowned paths changed (<paths>)`; both exit `0`.

## Entries and kinds

`nodes.<node>.commands` holds the entries. Every entry has an `id`, a `kind`, a `cwd` (inside the
repository), the `run` argv (a list; no shell), its `requires`, its `inputs` (or `"reuse": false`),
and optional `env_exit`/`env_patterns` that turn a known environment failure into an unexpected
`NOT RUN` with a `fix`.

Kinds:

- `check` — a static check, formatting check or lint;
- `test` — a test command, with an optional `related` strategy, or a slow check that is left to the branch
  gate and CI: `android.lint`, `android.release-hook-guard` (it builds the minified release APK) and
  `supply-chain.supply-chain` have no `related`, so the task gate reports them as branch-only;
- `device` — a run that needs a real device or emulator; both gates report
  `NOT RUN (device test; real-device rule)`;
- `platform` — a macOS, Windows or release-only command; both gates report it as an expected skip.

`nodes.<node>.none` states why a node has no commands. Producers are not command kinds: they are
`producers[]` entries referenced by a `generated` requirement (see below).

A command or producer must not carry a `doc` field and a node must not carry an `excluded` list: the
table is the single source of the commands the verifier runs. The loader rejects either key as a
table error naming the entry and the field (for example `command '<id>': unknown field(s) doc`), so
a stale table cannot load.

`docs/checks/verify_table.py` checks one direction only: the table must not repeat a command a node
documents. It reads every shell fenced block of a node's `AGENTS.md` and of every rule that file's
`## Rules` section lists, with the verifier's working-directory rules (a section's "Run from `<dir>`"
sentence, and `cd` lines for the lines after them). A documented line is a duplicate when:

- its argv and working directory equal those of a `check` or `test` entry of any node; or
- it is a task-only `./gradlew` line and every task it names is a task of `check` or `test` entries
  run from the same working directory. Value-less Gradle options (`-q`, `--offline`) are ignored
  when comparing; any other argument (for example `--tests "<class>"`, `-Pkey=value` or `-x <task>`)
  makes the line targeted, and a targeted line passes.

`device`, `platform` and producer commands pass, and so does a documented line the table does not
hold: a doc no longer needs a table entry. `python3 docs/checks/check_agent_files.py --root .` runs
the check. The comparison is exact argv, so a doc line with a shell glob that expands to table
commands is not detected: remove such a line by hand (`.agents/rules/scripts-verify-commands.md`
says the same).

The verifier's own documented lines (`python3 -I scripts/verify.py` and `--branch`) stay in
`scripts/AGENTS.md` with no entry: they run the table, so the table cannot gate on them.

## Related tests and strategies

A `test` entry with `related` runs, in the task gate, only the tests the strategy resolves from the
changed files. An empty resolution is a `tests: none related (<files>)` note, never a run. A `test`
without `related` is branch-only in the task gate (`NOT RUN (branch gate only: ...)`). Fields by
strategy:

- `name-map` — `sources` maps a changed file through the `tests` template; a changed test file is
  its own target. Android resolves a Kotlin test class to its package-qualified name and passes
  `--tests=<fqn>`.
- `self` — a changed file matching `tests` is its own target.
- `crate` — the changed paths' crates map through `crates` to their documented Gradle test task. The
  `rust` node's one crate command, `./gradlew rustTest`, is all of its tests (the stated limit).
- `files-arg` — a list-only `resolve` argv receives `{changed}` and prints related test files. No
  entry uses it today: vitest 4.1.12 has no list-only related resolver that accepts explicit paths
  (`vitest list --filesOnly` takes a git `--changed` revision, and `vitest related` executes tests),
  so the extension uses `name-map` plus `self` with `within: package.json:scripts.test`.

`within` optionally intersects the resolved targets with an allowlist; `package.json:scripts.test`
means the test files that script names, so a suite `npm test` does not run is never a task-gate
target.

`{targets}` expands once per target: a bare `{targets}` item becomes one argv item per target
(`python3 -m unittest A B`), and an item that contains the placeholder is copied once per target
with the placeholder replaced — `--tests={targets}` becomes `--tests=A --tests=B`. Use the second
form for a flag that repeats per target.

The extension's narrowed run is `./node_modules/.bin/vitest run {targets}`, not `npx vitest`:
`verify/check-remote-code.mjs` forbids `npx` in `scripts/`, and the local binary is the one
`npm test` uses. `./gradlew protocolCheck` stays one aggregate `test` entry; Gradle itself orders the
`rustHostJni`/`rustWasm` producers, so the verifier does not add a producer chain for it.

## Producers and generated outputs

A `generated` requirement names an output directory and a producer. Before every consumer runs, the
verifier runs the producer chain immediately before it, even if an earlier step of the same run ran
that producer (another step may have rewritten the output). The producer's build tool decides
whether anything is rebuilt. After it succeeds the output must exist, and its digest is captured
for the remembered-pass key (if the node is reusable).

Producers today: `rust.wasm` (`./gradlew rustWasm` → `web-extension/rust-wasm/pkg`),
`web-extension.build` (`npm run build` → `web-extension/dist`), and `rust.hostJni`
(`./gradlew rustHostJni` → `build/rust/host-jni`, documented so the line is covered; no current
consumer, because `protocolCheck` builds it itself). `web-extension.bundle` and
`web-extension.browser` require `rust.wasm` and `web-extension.build` as CI does.

## Requirements and fix text

A requirement is `tool`, `path` or `generated`. A `tool` requirement names one resolver:

| Resolver | Resolves like |
|---|---|
| `java-home` | Gradle: `JAVA_HOME`, else `java` on `PATH`; the major must match `.java-version` |
| `android-sdk` | `android/local.properties` `sdk.dir`, else `ANDROID_HOME`, else `ANDROID_SDK_ROOT` |
| `android-ndk` | the first existing candidate directory; its `source.properties` must match `rust/ndk-version` |
| `path-tool` | an executable on the effective `PATH`, from `args.cwd`, version-checked against `args.min`, `args.exact` or a pin file |
| `rustup-toolchain` | `rustup show active-toolchain` in the `args.toolchain_file` directory |
| `playwright-chromium` | `VELES_TEST_CHROMIUM`, else the executable the pinned `playwright-core` reports |

A `path` requirement is a directory or file that must exist (for example
`web-extension/node_modules`); its fix says how to provision it. A missing requirement makes the
step an unexpected `NOT RUN` with the requirement's `fix`, and the run exits `2`.

Each requirement carries the exact fix text a maintainer needs: the pinned value and where it is
pinned, what was found (with a bounded candidate scan), and the command that fixes it — often
`python3 -I scripts/verify.py config set <key> <candidate>`. `--list` prints
`targets unresolved: <reason>` when a related-target resolver cannot run.

`./gradlew bridgeInstall` is setup, not a gate: it installs `native-bridge/node_modules` (the
`native-bridge.node-modules` requirement) with `npm ci --ignore-scripts` and rewrites the stat-mode
inputs that `bridgeFormat`, `bridgeLint`, `bridgeTypecheck` and `bridgeTest` hash, so running it as a
check would defeat their remembered passes; the requirement's fix installs it once. `installer.fixture`
is a `platform` entry with the honest `ci` value `"none (no CI job; a local fixture producer)"`.

## Remembered passes

Both commands of the verify gate reuse a pass; a run by hand runs every selected command. The key is a sha256 over the plan,
the node entry, the effective environment (build-affecting variables and every resolved tool's path
and version), the affected tracked and changed files (for a changed file also whether git tracks it, because some checks
list only tracked files: a pass with an untracked file does not cover its commit), the declared input trees, and each consumed
generated output. The source side is computed before and after the run; a record is written only
when both are equal and no step declares `"reuse": false`. Records live in
`build/verify/passes.json` and are deleted on that node's `FAIL` or `NOT RUN`; any read that cannot
complete is a miss. A remembered node prints `PASS (remembered)`.

Declare in `inputs` every file a command reads that the component map gives to another node.
Choose `"reuse": false` when you cannot bound a step's inputs; `--branch` and CI always run fresh. The complexity
check is never remembered, because it compares with the merge base, which is not one of its files.

## Generated files

- `build/verify/runs/<run-id>/<step-id>.log` — one log per step (stdout and stderr merged); the
  newest 10 run directories are kept.
- `build/verify/last-run.json` — version 1, the last run's nodes and steps.
- `build/verify/passes.json` — the remembered task-gate passes.
- `build/verify/lock` and `build/verify/running.json` — the run lock and the live process groups;
  a second run by hand exits `2` with "verification already running".

The summary is capped at 8 KiB; past it, later nodes keep their status line and a pointer to
`last-run.json`. A failure block has the step id, the re-run command, the last 60 log lines and the
log path.

## Machine config and the effective environment

The machine config is `<git-common-dir>/veles-verify/tools.json` (version 1), shared by every
worktree of the checkout. Keys: `java_home`, `android_sdk`, `android_ndk`, `path_prepend`.

- `python3 -I scripts/verify.py config set <key> <value>` validates the value as the matching
  resolver does, writes the file atomically and prints the result.
- `python3 -I scripts/verify.py config show` prints the config path, every key and its value, and
  what each resolves to.

A step's effective environment is the inherited environment with `JAVA_HOME`,
`ANDROID_HOME`/`ANDROID_SDK_ROOT` and `ANDROID_NDK_HOME` set from the config, and `PATH` prefixed
with `path_prepend` then `$JAVA_HOME/bin`. A difference between `android/local.properties`
`sdk.dir` and the effective SDK is reported by `config show` and under the `android` node; the
verifier never writes `local.properties`.

## The verify gate

The agent harness verify gate (`.agents/harness/verify-gate/`, skill `agent-harness-verify-gate`) runs
from the agent harness hook runtime (`.agents/harness/hook-runtime/`, skill
`agent-harness-hook-runtime`) on both hosts: `.claude/settings.json` holds one runtime entry per event, and
`opencode.json` loads `./.agents/harness/hook-runtime/opencode`. Both are copied tools: never edit them;
update them with each tool's `update`. CI runs the `check` of every tool in `.agents/harness/lock.json`. The
tools need Node 24: the entries that start one require `harness.node`, the others keep `node` (22).

`verify-gate.gates` in `.agents/harness.json` configures two levels:

| Level | Runs | Started by | Limit |
|---|---|---|---|
| `turn-end` | `python3 -I scripts/verify_gate.py` | the hooks, for a ticked task in `openspec/changes/*/tasks.md` and at every turn end; by hand `node .agents/harness/verify-gate/cli.mjs run` | 1,740 s |
| `task-end` | the command above, then `python3 -I scripts/verify_gate.py --push` | an agent or a person: `node .agents/harness/verify-gate/cli.mjs run task-end` | 3,600 s for both |

An edit alone starts no check.

- **The turn-end command** runs the task gate in the active checkout, with remembered passes, on a clean and
  on a dirty tree. Its deadline is the level's limit less 60 seconds.
- **The push check** (`--push`) refuses a checkout with a staged, modified or untracked file: it exits `2`,
  starts no check and says to commit or remove the changes. Otherwise it runs the task gate with
  remembered passes, so a node that passed at the turn end with the same inputs is not run twice. Its deadline is what the `turn-end` limit leaves of the `task-end` limit, less 60
  seconds. A pass of the whole level on a clean checkout is the proof that opens the push gate
  (`docs/hook-delivered-rules.md`, "The push proof").
- **A deadline that cuts a run short** is a failure, never a pass: run it again.
- **When nothing starts.** The gate starts a command only when something changed since that command's last
  pass: the content or the time stamp of a tracked or an untracked, not ignored file, the branch, the merge
  base or the gate settings. After a commit that changes no content, `run task-end` takes seconds and moves
  the proof to the new HEAD.
- **Contention.** A command that finds `build/verify/lock` held waits for it, for at most half of its budget,
  and then reads the tree again. A longer wait exits `2` with `verification already running`. It does not
  wait for a process group of a dead run that cannot be stopped. A second gate run waits for the first one.

A failure blocks the turn end of an agent that edited files in the session while none of its subagents runs: at
most 3 times for the same failure and 10 times in a session. In the other cases, and after these limits, it is
a notice. A failure after a ticked task is added to the tool result. The skill has the messages, and
`AGENT_HARNESS_TRACE=1` gives timings.

The hook runtime follows a Claude Code session that moves into another worktree of the same repository: the
event uses that worktree's own copy of the tools, `.agents/harness.json` and `scripts/verify_gate.py`. A
separate clone, another repository, or a linked worktree without the copied runtime is left alone.

## CI only

The table is local and Linux-first. These stay "CI only" or out of the table, each with the reason
it is not a gate:

- **Device and emulator**: Android instrumented tests (`./gradlew connectedDebugAndroidTest`) need
  KVM and an emulator image; the table has the `device` entry, and both gates report it as an
  expected skip.
- **macOS and Windows**: Xcode/`DEVELOPER_DIR`, the NSIS, MSVC and Python 3.12 provisioning, the
  release installer builds, and the owner-only signing/notarization steps. No resolver exists for
  them; the `installer` node's `platform` entries are expected skips, and the rest is recorded in
  the inventory. The `codesign --verify`/`-dvvv`/`-d -r-` inspection and the `log show` TCC capture
  in `.agents/rules/native-bridge-test-app-tcc.md` are macOS-only lines with placeholder paths, so
  they are not gates either.
- **Build/-cleaning sequences**: CI's Rust `jni-integration` sequence (`./gradlew clean`,
  `rust/scripts/assert-clean.sh`, the APK/JNI assertions, `npm ci`) would delete `build/verify/`
  (the verifier's own state and lock), so it is not a local gate; `rust/scripts/assert-clean.sh`
  only makes sense after `./gradlew clean`, which removes the verifier's state.
- **CI provisioning**: the exact Node/npm pins (26.8.1 / 11.19.0), the JDK and Android SDK/NDK
  setup, Playwright Chromium, and `npm ci`/`installCargoDeny` are represented as requirements and
  their fix text, not as commands.
- **Build artifacts and setup**: `./gradlew assembleDebug`, `bridgeBuild`, `bridgeManifests` and
  `bridgePackage` are products, not gates (`bridgeHostBuild` is compiled only on the Windows and
  macOS CI runners). `npm ci`, `npm ci --ignore-scripts --prefix verify`, `./gradlew rustInstall`,
  `installCargoDeny`, `./gradlew installGitCliff` and `./gradlew installGitleaks` are setup:
  requirements or the `cargo-deny`/`cargo-cyclonedx` fixes stand for them, and `scriptsTest`
  depends on the two install tasks. `./gradlew bridgeInstall` is setup too; its stat-mode reason is
  under "Requirements and fix text".
- **Release and packaging**: `assembleRelease`, the extension's `npm run package`, `./gradlew
  rustJni` (the product-input build for the three Android JNI ABIs, which the release pipeline
  builds), the native product builds and the release-only workflows are products, not gates.
- **Duplicates and aggregates**: `./gradlew bridgeInstallerSupplyChain` is not an entry: it runs
  the same `verify/verify-supply-chain.sh` as the canonical `supply-chain` entry, which is the one
  entry so no plan runs the script twice.
- **Examples and callers**: the `commits/cli.mjs lint --title`, `components.py changed --base <sha>`
  and `last_green.py --pr … --head …` lines under `scripts/` are examples
  or CI callers whose arguments the workflow supplies; they validate a message, select nodes or
  talk to GitHub, not the tree. The verifier's own `python3 -I scripts/verify.py` lines are not entries
  either: they run the table.
- `npm run test:connector-browser` is in no node doc and no CI step, so it is outside the inventory.

## Known limits

Accepted at the design review; each has a workaround.

1. A Gradle home redirected through a Java option (`JAVA_TOOL_OPTIONS` or another option setting
   `user.home` or `gradle.user.home`) is not followed, so edits under that home do not invalidate a
   remembered pass. Run `python3 -I scripts/verify.py --branch`.
2. A deadline that expires outside a running command (during hashing or between steps) reports the
   affected work as `no hit` or `not reached`, not as a timeout. Run it again.
3. A producer whose build tool does not track an input (for example Cargo profile variables such as
   `CARGO_PROFILE_RELEASE_OPT_LEVEL` for `rustWasm`) can be judged up to date and leave a stale
   output after that input changes. Delete `build/verify/` and the generated output
   (`web-extension/rust-wasm/pkg`, `web-extension/dist`, `build/rust/host-jni`) and run again.
4. Neither level sees a change of an ignored file, such as an installed dependency in `node_modules` or a
   generated package: nothing starts, and an existing push proof stays valid. Run
   `python3 -I scripts/verify.py` by hand.
5. A change of the content, or only of a tracked file's time stamp, while a gate run is under way discards
   that run's result. Do not edit, commit or switch branches meanwhile; run it again.
6. A turn end during a `task-end` run waits for it, because both need the gate's lock. Let the run end first.
7. A separate clone is verified only by its own hooks, in a session that was started there. Run
   `python3 -I scripts/verify.py` there.
8. The process groups of a killed run (for example a running Gradle) live until the next run's orphan
   cleanup. Run the verifier again.
9. The first run in a checkout that was never built compiles everything. With many affected nodes it can reach
   the level's limit and fail, about 28 minutes in. Run it again: the builds are warm by then, and both
   commands skip the nodes that passed. Missing packages and tools show as `NOT RUN` with their fix.
10. A remembered pass does not see a change of a file that belongs to another node when the command that reads it does
    not declare it in `inputs`. Declare such a file. Until then run `python3 -I scripts/verify.py` by hand; CI runs fresh.
