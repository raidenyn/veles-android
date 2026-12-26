# Retrospective

## Wins
- The offline `check` judges the committed logs without any toolchain, so CI time and review need no emulator.
- The GO rule was fixed before the recorded run.

## Misses
- The harness lost a failed leg's log, skipped the tool checks on single legs and reported a hung application as a missing tool. The whole-branch review found all three; no test covered a failing run from the command line.
- The firmware crate was formatted and linted only at the last task, after the evidence was recorded.

## Plan deviations
- `--record` is accepted only with `all`; `summary.json` also stores each log's digest and the build exit codes.
- Temporary files go below the cache, because `/tmp` on the host was full.

## Skill/workflow compliance
- Executor `executing-plans` with test-first steps; two review rounds.

## Surprises
- `libc` 0.2.192 breaks `esp-idf-sys` 0.39.0; QEMU's ESP32-S3 has no working ADC.

## Promote candidates
- For a harness, test each command's failing path through its command line, and run the linter in each task.
