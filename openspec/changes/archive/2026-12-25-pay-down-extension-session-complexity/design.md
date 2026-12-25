## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `PairingLink` drives one enrollment over the
link and `SessionActivation` finishes an interrupted one. `ClientSessionEngine` runs the reconnect handshake and the
protected records, with `requireBody` as the body check. `ChromeTrustRepository.update` is the one transaction that
reads, checks and writes the stored phones.

## Goals / Non-Goals

**Goals:**

- The twenty functions and every function split from them score 15 or less.
- The same observable behaviour: effects and their order, terminal stages, key erasure, store calls.

**Non-Goals:**

- Other entries of the baseline; none of them is in the extension.
- New shipped files or classes, or simplifying a check that a second one repeats.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **An ended attempt (`link.ts`).** An abort wins over a cancellation. An abort terminates the link and keeps the pending record; a cancellation disposes it and deletes the record. `isUnowned()` is synchronous and is checked at every place where the old code checked, so the normal path gets no new `await`. Inside the frame queue an abort is started and not awaited (`abortInFlight`), because `terminate()` waits for that queue.
- **Startup.** The machine is built before the connect. The close and record listeners are installed before the first send, in the same step as the check after the connect.
- **Confirm (`engine.ts`).** `#sealConfirm` erases every derived key when it fails and returns null. `#installConfirm` is synchronous and checks in this order: the state changed (erase, no effects), null (generic close), the deadline passed (erase, `handshake_timeout`); only then it installs the keys.
- **Phone confirm.** The mirror upgrade runs before the class is selected. After it: state changed, deadline, then the record becomes `active`. When a teardown follows directly after `#upgradeMirror`, the reset `confirmSendComplete` ends the step with no effects.
- **Delivery.** Refusals first (`#admits`), then the handler. Replies are sealed one after another in `ReplyLog.chain`; the log stops accepting when the handler returned and is drained before the state is checked. The first failed reply decides the stage, before a failure of the handler. A failure looks at the deadline first; a completed close-after-reply or `app_error` does not.
- **Trust.** Reads happen in the order key, then data. A key without data, or data without a key, is a store failure; both missing creates and writes the first snapshot. Expired pending records are dropped after validation and before the operation. The `store` and `peer` phases stay in the callback.
- **Bodies.** `requireAppErrorBody` and `requirePolicyStateBody` run the old checks in the old order.

## Risks / Trade-offs

- [A branch without a test changes] → new tests pass before the split; the diff is compared with the rules above in review; the Kotlin loopback and the Chrome run exercise both ends.
- [A new async function adds a microtask in which a teardown lands] → the state is checked again after it, as the rules say.
- [A split test checks less than before] → the assertion count of each existing test is the same before and after, measured in the clone.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
