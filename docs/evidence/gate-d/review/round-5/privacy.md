# Gate D round 5 — privacy

Reviewed the privacy diff from `23f520e55579203b5c90bae92cac68efbef02ca6` to `eef7c1c7e073df7605807f7c414fb526f00b614f`.

| Round 4 finding | Verdict | Evidence |
|---|---|---|
| P2-01 | not fixed | `web-extension/test/automatic-copies.test.ts` covers the new receive-relative cap. The offline replay confirmed the cap and reproduced a clipboard write after history expiry. |
| P2-02 | fixed | Unchanged; `test/background-services.test.ts` and `test/background-history-badge.test.ts` passed. Extension test paths are relative to `web-extension/`. |
| P2-03 | fixed | Unchanged; `test/store-texts.test.ts` passed. |
| PRIV-05 | not fixed | The expiry requirement still fails under P2-01. `test/offscreen.test.ts` passed for late approvals; the replay covers the earlier handoff it does not exercise. |
| PRIV-06 | fixed | Unchanged; `test/delivery/history-store.test.ts` and `test/background-services.test.ts` passed. |
| Commit-request time counted twice | rejection accepted | `web-extension/src/offscreen.ts:43–49` charges the whole round trip against the reported budget because receipt-to-reply time cannot be isolated with the response fields. The resulting early refusal is conservative; `test/offscreen.test.ts` passed. |
| D6 and normative cancellation disagree | not fixed | The spec now explicitly allows a write if removal follows approval. It still promises to stop a write if removal precedes approval, even if the worker has not received the cancellation. The worker suite covers delivered cancellation; it does not establish that order across senders. |

## Remaining and newly observed findings

- **Medium — P2-01 / PRIV-05: a rollback still allows an expired write.** `web-extension/src/background/automatic-copies.ts:44–45` starts the sender's full remaining budget on receipt. With a 1,000 ms lifetime, a request received at 100 ms after a 500 ms wall-clock rollback still permits a write at 1,001 ms, after history expiry; the write is blocked at 1,100 ms. The change bounds the overrun by transit time when the sender reports the original budget. In a separate replay, a rollback between the history's deadline sample (`web-extension/src/delivery/history.ts:121–129`) and the connector's `Date.now()` (`web-extension/src/connector.ts:3109–3117`) inflated the transmitted budget to 1,500 ms even with zero transit. Both replays used the actual history, connector port, worker admission tracker and offscreen helper with injected clocks and a fake clipboard.
- **Low — The cancellation spec still uses page removal instead of worker receipt as its boundary.** `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:4–7,15–21` promises no write when the user removes the phone before worker approval. The connector sends cancellation asynchronously (`web-extension/src/connector.ts:3121–3125`); if that message is still in transit when the offscreen commit is processed, the worker can approve and the helper can write even though the event has already left the page. The code can enforce the boundary for cancellations received by the worker before approval (`web-extension/src/background/services.ts:114–118,129–155`).

## Verification and limits

240 tests passed across 10 focused extension suites. The replay used in-process message stubs; cancellation delivery order was assessed by inspection. No Chrome scheduling, system clipboard, Android instrumentation or real-device behavior was tested under the review rules. Protocol, cryptography, host, installer and supply chain were outside this part.

Verdict: 0 critical, 0 high, 1 medium, 1 low
