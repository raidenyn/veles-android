# Gate D round 6 — privacy

Reviewed `eef7c1c7e073df7605807f7c414fb526f00b614f..6e55135e511fda2cb30b97198f2f61675a74acff`.

| Round 5 item | Verdict | Evidence |
|---|---|---|
| P2-01 | known limit as described | `web-extension/src/delivery/history.ts:129–137` now returns both values from one deadline calculation. `web-extension/src/connector.ts:3109–3117` forwards them unchanged, so a rollback no longer adds its magnitude to the transmitted budget. The history and automatic-copy unit suites cover calculating and forwarding that budget. The accepted in-transit case still has the bound described by the owner; see the separate pre-dispatch case below. |
| P2-02 | fixed | Unchanged; `web-extension/test/background-services.test.ts` and `web-extension/test/background-history-badge.test.ts` passed. |
| P2-03 | fixed | Unchanged; `web-extension/test/store-texts.test.ts` passed. |
| PRIV-05 | known limit as described | The in-transit exception is recorded in `openspec/changes/pass-release-candidate-review/brainstorm.md` under the owner's December 30 decision. Once the worker registers the request, its monotonic cap and the offscreen page's last check do not add another transport allowance. `web-extension/test/automatic-copies.test.ts` and `web-extension/test/offscreen.test.ts` passed. |
| PRIV-06 | fixed | Unchanged; `web-extension/test/delivery/history-store.test.ts` and `web-extension/test/background-services.test.ts` passed. |
| Commit-request time counted twice | known limit as described | `web-extension/src/offscreen.ts:43–49` still charges the full commit round trip against the worker's reported time left. This can refuse a still-live copy early; it cannot make a late approval write. `web-extension/test/offscreen.test.ts` passed. |
| D6 and normative cancellation disagree | fixed | `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:4–7,15–21` now gives the worker's receipt of cancellation as the relevant boundary. `web-extension/test/background-services.test.ts` covers receipt during admission, after commit, and cancellation of one of two waiting copies. |

## New finding

- **Low — The elapsed-time bound starts before dispatch.** `web-extension/src/connector/automatic-copy.ts:94–98,179–182` samples the budget before generating the copy ID and dispatching the message; `web-extension/src/background/automatic-copies.ts:44–45` starts counting that budget on receipt. There is no `await` in between, but the connector can be descheduled there. A deterministic replay paused for 100 ms at ID generation, stepped the wall clock back 500 ms, then delivered the request with zero simulated transit. For a 1,000 ms lifetime, history had expired at 1,001 ms but the worker still admitted the copy; it stopped admitting at 1,100 ms. With zero preparation and transit delay it stopped at 1,000 ms. The owner's bound is accurate for time in transit, but the full bound is elapsed time from the history sample to worker registration, which includes this pre-dispatch delay. No extension beyond that full interval was found in the reviewed handoff.

## Verification and limits

234 tests passed across 10 focused extension suites. The clock replay exercised the production history, automatic-copy controller and worker tracker with injected clocks and stubbed message delivery; it measured admission, not a browser clipboard write. I did not exercise Chrome scheduling, a system clipboard, Android or real devices. The Android test-dispatcher diff keeps `Dispatchers.Default` in production and was outside the clipboard privacy review. Protocol, cryptography, host, installer and supply chain were outside this part.

Verdict: 0 critical, 0 high, 0 medium, 1 low
