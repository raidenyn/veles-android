# Retrospective

## Wins
- The second review round found faults that the tests had not: a wall-clock rollback in automatic copy, an overwrite on the first publication of a registration, and two gaps in the spec text (`docs/gate-d/findings.json`).
- The device runs found a phone Bluetooth stack crash and a case that already failed on the base commit, and both were told apart from this change.

## Misses
- The new repository checks (design D13) were written after the review of their part and needed five more rounds (8 to 12).
- The push gate does not run `scriptsTest`, so a missing path entry in `.github/components.json` reached CI.
- A test harness race in the native host and a dispatcher race in an Android test reached CI.

## Plan deviations
- D13 was added after the plan, on the owner's answer of 2026-12-31.
- Workers ran one after another, not in parallel.

## Skill/workflow compliance
- Review rows were recorded as done before verify noticed that D12 made two of them outdated.

## Surprises
- A runner image changed its compiler between two comparison runs, and the lock of the release tools had to be updated.

## Promote candidates
- Write checks that back a matrix row before the last review of their part.
- Run `scriptsTest` when `verify/` or `.github/` changes.
