## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `lifecycle-driver.py` runs one acceptance case:
`anchor.py` proves which source and executable are used, `runner.py` assembles the case, `lifecycle.py` runs its actions and
cleans up, `rig.py` reads the phones. `validate-evidence.py` then judges the recorded run.

## Goals / Non-Goals

**Goals:**

- The 33 functions and every function split from them score 15 or less.
- The same observable behaviour: verdicts, defects and their order, refusal texts, records, exit codes, and what the tests assert.

**Non-Goals:**

- The functions of `native-bridge/installer/`, new files, or merging similar checks.
- The two tests that fail on the base commit.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Validator.** Defects are added in the old order. The top-level check methods keep their names, because a crash inside one is reported with its name. A value that cannot be hashed fails at the same point as before, so the defects found up to there stay. The walk of the run directory uses one stack frame for each directory level, as before, so the same depth is accepted. When the chunk size of a link is unknown, receipts are still checked, except for their digest.
- **Anchor.** The checks run in the order document, checkout root, evaluator files, whole tree, executable. No code of the checkout is executed before its bytes were checked. The bytes that are executed are the ones that were hashed.
- **`execute_case`.** Before the recorder exists, a wrong platform, a changed executable or a missing origin gives a blocked record; every other refusal propagates, also a `Blocked` from reading the extension's identity. After it, every failure ends in a finalized record. The lock is stored before it is acquired. The work directory and the lock are given back from every exit, unless a recovery journal exists.
- **`run_case`.** Cleanup always runs, then every post-check, then the record is finalized, and only then the first interrupt is raised: of the actions, the cleanup or the post-checks, in this order. A refused registration is still undone when it had already changed something.
- **Phone rig.** The commands to the phone and the page keep their order. All payload budgets are read before the first send. A capture is written before the verdict that rests on it. "Not observable" stays `Blocked`, and an observed violation stays a product failure.
- **Command lines.** The order of the argument checks and the exit codes stay.
- **Simulated phones.** The models are asked in the old order, since one expression can match several. An expression that no model knows still fails the test; `None` is an answer.

## Risks / Trade-offs

- [A branch that no test runs changes] → old and new code were compared with random input and injected faults for the functions with the most branches; the rest is compared with the rules above in review.
- [Only a run on Windows or macOS takes some paths] → the tests simulate both systems; the suites and the real Bluetooth probe also run on the MacBook. The Windows path of `execute_case` was compared with every collaborator replaced.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
