## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. A message of the native host passes
`gateNativePort` (is this page's generation still valid?), `NativeConnectorPort` with `validateInbound`, then
`ConnectorController`, `ConnectorState` and `SessionManager`. `buildViewModel` turns the state into the page.

## Goals / Non-Goals

**Goals:**

- The fifteen functions and every function split from them score 15 or less.
- The same observable behaviour, diagnostics and error stages included.

**Non-Goals:**

- Other entries of the baseline, also in the extension (#222).
- New files, new classes, or merging the similar checks of `protocol.ts` and `port.ts`.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Order of the error checks.** Shape, handles, request id, pending request, then the operation (`errorRequestMismatch`), the named handle (`unknownErrorHandle`) and its generation (`errorGenerationMismatch`). The first contradiction gives the stage. Without a request id, the phase check comes before the handle check.
- **Order of the request refusals.** Closed, no port, phase, fields, cap; only then an id is taken. A refused request takes no id and posts nothing.
- **Order of an event in the controller.** Ready, scan accepted, connection accepted, scan timer cleared, state applied, record delivered, change emitted, port closed on a violation. A request's context is forgotten also when it does not match.
- **State.** The diagnostic entry of an event is written before its outcome, except for `device_found`, which writes it last and only when applied. A device is evicted before the new one gets its generation.
- **Gate.** `pump` has one `await`, for the authorization. `deliverNext` and `finishEnded` are synchronous and run inside its `try`, so a listener that throws still closes the port.
- **Sessions.** After each `await` in `applySend` and `applyAuthenticated`, `isCurrent` is checked as today. `applySend` returns false when the session ended, and the loop stops. Owed records are erased in `finally`, also after a failure.
- **Bootstrap.** The launcher ping is answered only after ownership was won.

## Risks / Trade-offs

- [A branch without a test changes] → new tests pass before the split; the diff is compared with the rules above in review; the flow runs in Chrome.
- [The extra microtask in `SessionManager.apply` lets a disconnect in between two effects] → the loop checks `isCurrent` before every effect, as it does today after each `await`.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
