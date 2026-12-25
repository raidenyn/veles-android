## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `Registry` holds at most eight pairing
executions and answers the versioned byte commands of `protocol/docs/otp-03-api.md`. `pairing_command` is its only
product caller; it passes the time in and wipes the answer.

## Goals / Non-Goals

**Goals:**

- The three functions and every function split from them score 15 or less.
- The same answer, the same live handles and the same next handle after every command.

**Non-Goals:**

- Any change in `spake2.rs`, `lib.rs`, `pairing_command` or `conformance_start`.
- Making the two start paths check in the same order.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Every command** first drops the executions that are 300 seconds old or older, or that start later than the given time. Only then the size (at most 4105 bytes) and the version are checked.
- **A malformed command (`refuse`)** destroys the handle in bytes 2 to 9, except when the opcode is 1: a start holds the role and the code there, not a handle.
- **Start (`start`)** checks in this order: length, role, free capacity, then code and context. So a full registry answers 4 for a bad code, but 1 for a bad role, and draws no entropy.
- **Conformance start (`start_conformance`)** checks its whole input before the capacity. It exists only with the `conformance` feature, which no product build enables.
- **Handles** change only in `admit`, so a refused start uses up no number.
- **A command on a live execution (`advance`)** removes the execution first and puts it back, with its first creation time, only after a successful exchange or confirm. Finish, close and every failure end it.
- **Secrets:** `step` returns its bytes in `Zeroizing`, as the inner match did.
- **Test decoder:** `decode_base64` keeps its checks, their order and the error texts. The three helpers return the reason, and `decode_base64` adds the text around it.
- **Vector test:** every assertion stays, and the count of at least four tested vectors too.

## Risks / Trade-offs

- [A branch without a test changes] → new tests pass before the split; review compares the diff with the rules above; the device run exercises both consumers.
- [CI does not run the `conformance` feature] → the plan runs its unit tests, its WASM vectors and its JNI vectors by hand.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
