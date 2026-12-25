## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. A frame of Chrome passes `exceeds_nesting_limit`
and `parse_request`, then `Core`. A Bluetooth callback passes `AdmissionGate` and the ingress (`Shared.commit`), then
`Core`, which gives fragments to the `Reassembler`. `winrt.rs` owns the Windows radio objects.

## Goals / Non-Goals

**Goals:**

- The eighteen functions and every function split from them score 15 or less.
- The same observable behaviour: answers, error stages, event order, release of resources, and what the tests assert.

**Non-Goals:**

- The Python entries of `native-bridge/host/scripts/` and the entries of `native-bridge/installer/`.
- New files, new public items, or merging similar checks.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Request.** Strict JSON, envelope version, request id and type come first, and a failure there stays without an answer. Then the phase decides: before `ready` only `hello`; after it the API version, then the kind. For each kind the set of fields is checked before the values. `send` tells an oversize record from bad base64.
- **Nesting.** Brackets inside a string do not count; an escaped quote does not end it.
- **First fragment.** Expiry runs first. A live id is a conflict before the declared length is checked; the length is checked before a budget is reserved.
- **Ingress.** The release terminal is admitted also when admission is closed; every other event is refused then. A completion for an unknown request is stale before its link is looked up. An overflow latches before the event is dropped, and nothing is announced for a refused event.
- **Gate.** Before `open`, a fragment or a control that does not fit fails the gate; an advertisement is dropped.
- **Tick.** Requests expire, then partial records, then scans are stopped. The function ends at the first event that cannot be emitted.
- **Windows scan.** `prepare_scan` still holds the adapter and both handlers while it waits for the start. Each failure of the wait stops the watcher before it returns.
- **Windows link.** The MTU wait comes after the service was acquired and before the characteristics are looked up. An error of a moved function returns through `set_up_link`, whose `SetupStack` closes what was acquired. The write batch is erased after its result was emitted. A failed batch poisons the link, and a poisoned link never becomes clean again.
- **Test model.** `FragRun` reads the program bytes in the same order; peers, model and clock advance as before.

## Risks / Trade-offs

- [A Windows branch that no test runs changes] → the diff of `winrt.rs` is small and is compared with the rules above; the flow runs in Chrome on Windows.
- [A split test checks less than before] → the assertions move unchanged, and the smoke driver gives the same result for a fixed seed.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
