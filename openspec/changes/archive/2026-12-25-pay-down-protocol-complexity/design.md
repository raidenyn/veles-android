## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. The modules in `protocol/checks/` read the protocol contract in `protocol/v1/` and decide which bytes, messages and traces it accepts. `oracle.py` recomputes the crypto fixtures with an implementation of its own. The tests compare both with the committed fixtures.

## Goals / Non-Goals

**Goals:**

- The 37 functions and every function split from them score 15 or less.
- The same observable behaviour: accepted and refused input, refusal stages and texts, the order of errors, effects and outputs, exported names, reports, exit codes, and what the tests assert.

**Non-Goals:**

- Other functions of `protocol/`, new files, merging similar checks, and any change to the contract, the fixtures or the specification.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Readers.** Input is refused at the same check as before, with the same stage and text. A length is checked before the bytes are read or a buffer is allocated. In `Reassembly`, a conflict between fragments is reported before a wrong total.
- **Transaction ids.** The open transaction is stored and deleted under the same key as before.
- **Guards.** `GUARD_CHECKS` is evaluated in its written order, which is the old order. The first guard that fails ends the evaluation, so later guards add no reason. The two guards on the session class and the two on the transmit rate are each evaluated together.
- **Transitions and effects.** State changes, counters and effects happen in the old order. A refused trace reports its refusal, with no final state and no effects.
- **Bridge host.** Timeouts are emitted before a new request is handled. Input is refused in the old order. When a malformed request reuses a live id, the host closes and `feed` returns no output.
- **Bridge traces.** Every check of a step runs in the old order, and the checks on request timeouts still run after the walk.
- **Loader.** Errors of a fixture are collected in the old order, and a fixture that an earlier check stops is not checked further.
- **Crypto.** The engine and the oracle stay independent: neither takes code or tables from the other. A negative fixture is proved by the same comparison, and a missing or stale report leaves the fixture unverified without an exception.
- **Evidence.** The scanner finds the same tests with the same bodies. No test name changes.
- **Oracle.** Options, output, report and exit codes stay. The code runs on Python 3.8.
- **Error messages of the engine.** Where malformed input makes the JavaScript engine throw, the expression that fails keeps its name, because the message reaches the caller.
- **Tests.** Every assertion of a split test is still made for the same input.

## Risks / Trade-offs

- [A branch that no test runs changes] → old and new code were compared with random, altered and directed input; `brainstorm.md` lists the branches that this did not reach, and the review reads those.
- [A check becomes weaker and still passes, because the fixtures are correct] → the comparison used mostly wrong input, and compared the refusals with their texts.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
