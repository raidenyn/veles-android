# Gate D round 4 — privacy

Reviewed `66294bb712b7d42d66365f6d931e15d37caefc3a..23f520e55579203b5c90bae92cac68efbef02ca6` for extension clipboard privacy, D6 and its spec delta, and the Android notification test adjustment.

| Round 3 finding | Verdict | Evidence |
|---|---|---|
| P2-01 | not fixed | `web-extension/test/offscreen.test.ts` now verifies the exact post-approval rollback from round 3. The same expiry invariant still fails if the clock rolls back before the worker receives the initial request (below). |
| P2-02 | fixed | The session-storage listener and alarm sweep are unchanged; the worker and badge tests passed. |
| P2-03 | fixed | The Chrome Web Store data disclosure is unchanged; the store-text tests passed. |
| PRIV-05 | not fixed | Expiry is still open as P2-01. I accept D6's worker approval as the cancellation commit point, provided the normative requirement uses that boundary (below). |
| PRIV-06 | fixed | The history-write sweep is unchanged and its focused tests passed. |

## Remaining and new findings

- **Medium — P2-01 / PRIV-05: A clock rollback during the initial connector-to-worker hop still extends expiry.** `web-extension/src/connector.ts:3109–3116` sends only the projected wall deadline; `web-extension/src/background/automatic-copies.ts:34–35` reconstructs the monotonic deadline from the wall clock at receipt. In an offline check using the actual history, admission and offscreen modules with fake clocks, the connector projected a 1,000 ms deadline; the worker received the request at 100 ms after a 500 ms rollback and admitted a write at 1,001 ms. The history reported the event expired, and the helper wrote once. The new offscreen check cannot recover the time already added before the worker started tracking it.
- **Low — New: The helper can reject a live copy by counting commit-request time twice.** `web-extension/src/background/services.ts:145–149` samples the budget after the worker has checked admission; `web-extension/src/offscreen.ts:43–49` then charges the entire round trip against that budget. With no rollback, an event expires at 1,000 ms, the helper asks at 980 ms, the worker approves at 995 ms with 5 ms left, and the reply reaches the helper at 996 ms. The actual modules rejected this copy while the history still held it. The connector can report a failure for a code that was still eligible at execution.
- **Low — New: D6 and the normative cancellation requirement disagree.** `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:3–19` still forbids a clipboard write after the phone's event leaves the page. Under D6 and the implementation, removal after the worker sends approval but before the helper processes it can still produce a write. The approval boundary is reasonable for a cross-context operation, and the spec and removal scenarios need to state that boundary.

## Verification and limits

158 tests passed across eight focused extension suites, including automatic copies, offscreen, worker, clipboard, badge, history, connector copy and store text. Two additional offline scenarios used the actual modules with fake clocks and a fake clipboard. The Android instrumentation assertion now looks up the same `codeHash()` the production notifier uses; read only. No real Chrome worker scheduling, OS clipboard, Android instrumentation, lock-screen behavior or release package was checked. Protocol and cryptography, host, installer and supply chain were outside this part.

Verdict: 0 critical, 0 high, 1 medium, 2 low
