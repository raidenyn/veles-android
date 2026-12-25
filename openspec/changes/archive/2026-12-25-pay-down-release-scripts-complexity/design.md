## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `verify.py` selects and runs the checks of the changed components; the verify gate uses it before every push. `components.py` maps files to components, `last_green.py` finds earlier green CI results, and the `release_*.py` scripts plan, check and stage a release. `check-mac-comparisons.mjs` refuses direct comparisons of authenticators.

## Goals / Non-Goals

**Goals:**

- The 29 functions and every function split from them score 15 or less.
- The same observable behaviour: command lines, output, written files, exit codes, error texts, stored digests, and the order of checks and of calls to other programs.

**Non-Goals:**

- Other functions of `scripts/`, new files, changed tests, and any change to `verify-commands.json`, the component map or the workflows.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Validation.** Input is refused at the same check as before, with the same text. This holds for the component map, the command table, workflow runs and the config.
- **CI selection.** `components.py changed` writes its outputs before it reports unaccounted files. A run or job that belongs to another commit or attempt is never evidence. When the API budget runs out, the evidence found so far stays.
- **Release plan.** The previous release is checked before git-cliff runs. The legacy pass runs after the main pass and skips the commits that the main pass matched. git-cliff's version is checked against the commits only when the legacy pass added none.
- **Release assets.** All sources are chosen and checked before a file is copied. The sums cover the manifest.
- **MAC guard.** An environment error exits with 2 and never counts as a pass. Scan folders are checked before the mix of `--file` and `--scan` is refused.
- **Gate order.** Lock, orphans, environment, selection, plan, then the nodes in table order. The lock is released on every path.
- **Node run.** The deadline reserve is read once before a node starts and again before each step. A step's log number counts also when the step does not start. The reserve wins over an earlier failure, and a failed producer stops only its consumers.
- **Remembered passes.** The digests stay equal, so stored passes stay valid. An input that cannot be read, a link or a redirected Gradle home makes a node not reusable. A record is written only after a `PASS` with equal snapshots, and removed on `FAIL` and `NOT RUN`.
- **Runner.** A group is forgotten only after it is reaped and gone. The log and the streams are closed on every path.
- **Report.** When the report is capped, status lines and the pointer take the byte budget first, then failure blocks, then notes. The printed order stays: each status line with its notes, the failure blocks, the pointer. The first block that does not fit is trimmed, and later ones are dropped.
- **Plan.** Steps that need no generated output come first, in table order. Then each consumer follows its whole producer chain.

## Risks / Trade-offs

- [A branch that no test runs changes] → old and new code were compared with random, altered and directed input; `brainstorm.md` lists what this did not reach, and the review reads that.
- [`verify.py` checks its own change, so a fault could hide itself] → the unit tests and the complexity check are also run directly, and CI runs them without `verify.py`.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
