# Gate D round 3 — privacy

Reviewed `ebc45f5602e8cf626f18e34613cacf34657e6a4a..66294bb712b7d42d66365f6d931e15d37caefc3a`.

| Finding | Verdict | Evidence |
|---|---|---|
| P2-01 | not fixed | The normal-clock late approval is fixed: `web-extension/test/offscreen.test.ts` checks approval at and after expiry. The two-clock projection is tested in `web-extension/test/delivery/history.test.ts`, but only a wall-clock deadline survives the message hop. A subsequent backward clock adjustment can still let the expired copy run. See the remaining finding below. |
| P2-02 | fixed | `web-extension/src/background/services.ts:160–164` listens to writes of the session history key independently of the connector notification. `web-extension/src/background/history-badge.ts:125–140` sweeps and arms the alarm even without a badge owner. `web-extension/test/background-services.test.ts` covers writes without a notification after freeze, after removal, and while still open, and checks that unrelated keys do not trigger a sweep. This verifies the worker wiring with a mocked Chrome API. |
| P2-03 | fixed | `docs/dev/chrome-web-store.mdx:34` lists the event ID, receipt time and lifetime, and distinguishes failure of a ready connection while the page is open from closing or reloading the connector. The store-text suite passed; the changed disclosure was checked by reading it. |
| PRIV-05 | not fixed | The original expiry requirement remains open as P2-01. Cancellation before the worker approves is covered by the worker tests; cancellation after worker approval but before the helper writes does not invalidate the approval already in transit. |
| PRIV-06 | fixed | The accepted missed-alarm residual is P2-02. The agreed behavior of keeping live codes when the connector closes is preserved. |

## Remaining finding

**Medium — A worker approval can outlive its event before the clipboard write (P2-01 / PRIV-05).** `web-extension/src/delivery/history.ts:117–129` projects the earlier clock onto wall time once, and `web-extension/src/offscreen.ts:7–11,38–44` checks only that wall time when approval arrives. An offline check using the actual history, admission and offscreen modules, with fake clocks and DOM, reproduced one write: a 1,000 ms event was approved at monotonic 999 ms, the wall clock moved back 500 ms, and the helper wrote at monotonic 1,001 ms although `history.wallExpiry` already returned `null`. A separate ordering leaves the same approval usable if the phone is removed after `web-extension/src/background/services.ts:142–145` approves but before the offscreen reply is delivered: the helper sees only the allowed response and the deadline. The worker's post-write check cannot undo a clipboard write.

No separate new finding in the reviewed fix diffs.

## Verification and limits

- Ran 176 tests across the focused worker, badge, offscreen, history, connector-copy and store-text suites.
- No real Chrome service-worker wakeup or alarm timing, OS clipboard, physical Android lock-screen rendering, Android instrumentation, or store submission was verified. The Android notification test change was read only. No fresh release packages were built. Previously closed findings were not re-audited; source-app admission (PRIV-03) remains the owner's decision. Protocol security, cryptographic correctness, Native Bridge, installer and supply-chain changes were outside this part.

Verdict: 0 critical, 0 high, 1 medium, 0 low
