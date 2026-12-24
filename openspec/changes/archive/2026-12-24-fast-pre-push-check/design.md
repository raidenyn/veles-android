Design: inline. The decisions are in `brainstorm.md`; this page adds only what an implementer needs beside them.

## Context

`run task-end` starts `verify_gate.py`, then `verify_gate.py --push`. Both run the task gate of `scripts/verify.py`. The first
reads and writes `build/verify/passes.json`; the second only wrote it.

## Goals / Non-Goals

**Goals:** a push check of about 3 minutes or less for a usual change in a built checkout. A reused pass covers the same tracked
content of the node and of the files its commands declare; CI stays the fresh run.

**Non-Goals:** a hard limit of 3 minutes; a faster first build of a new worktree; the limits in `.agents/harness.json`;
Gradle caches; the CI jobs.

## Decisions

- **D1: `kind: "test"` without `related`** for `android.lint`, `android.release-hook-guard` and `supply-chain.supply-chain`.
  The planner already leaves such an entry to the branch gate and prints a note. A new field would add a second way to say it.
- **D2: `push_run` passes `use_passes=True`.** The refusal of a checkout that is not clean stays before every attempt.
- **D3: `_files_digest` appends `path in index` to each changed path**, and `FINGERPRINT_VERSION` becomes 2. A modified tracked
  file keeps its key across its commit, so its pass is reused; a new file changes its key when it is added, so its node runs again.
- **D4: Declare files of other nodes.** The key covers the files of the node and the declared `inputs`. The commands of the task gate
  that need no Gradle were run in a clone with reset access times to list the files of other nodes that they read. Declared as a result: for
  `tooling.scripts-test` the raw-log script, both pairing-code scripts, `web-extension/package.json`,
  `gate-b-journeys.json`, and `RegexMessageHandler.kt` with its test; for `docs.gate-b-matrix` and `docs.tests` `protocol/conformance/gate-b-journeys.json`. For
  `tooling.root-aliases`, a Gradle dry run, the Gradle files of `android/` and `rust/` and `verify/cargo-tools.toml`, which the root build reads.
  Every `./gradlew` command and producer that runs from the repository root declares `verify/cargo-tools.toml` too, because the root build reads it while it is configured.
  Commands that only the branch gate runs (`tooling.verify-tests`, `native-host.build-contract` and the other `test` entries without
  `related`) need no declaration: no gate that records or reads a pass plans them, so no pass covers them, before this change or after.
- A run by hand still reads no record, so it stays the way to force a full task gate.

## Risks / Trade-offs

- [A lint, release-guard or supply-chain failure is found later] → `ci-ok` needs all three jobs; `verify.py --branch` runs them locally.
- [A remembered pass is wrong because an input is not in its key] → the files known to matter are declared (D4), `docs/verify.md`
  gets a known limit for the rest, and CI runs every check fresh.
- [A run still takes longer than 3 minutes] → the first build of a worktree and a change of many nodes can; nothing fails because of it.
