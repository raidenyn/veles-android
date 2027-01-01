# Round 5: protocol

Reviewed the protocol-related changes in `23f520e5..2ba1bedd`, including the automatic-copy contract and D6.

## Round 4 verdicts

- **PROTO-01 — fixed.** The trust-store capacity guard and its tests are unchanged.
- **PROTO-02 — fixed.** The pairing wrappers and their buffer-erasure tests are unchanged.
- **PROTO-03 — fixed against the revised contract.** Screen-on and unlock cleanup are unchanged. The revised screen-on regression uses a test dispatcher that never runs the session deadline coroutine; production still defaults to `Dispatchers.Default`.
- **PROTO-04 — fixed.** The replacement-window generation guard and its regression test are unchanged.
- **PROTO-05 — fixed.** The restart budget wording in `protocol/docs/veles-v1.md` and the store behavior are unchanged.
- **PROTO-06 — fixed.** `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:4–7,15–21` now names the worker's final approval as the cancellation boundary and conditions both removal scenarios on receipt before approval. `web-extension/test/background-services.test.ts` covers cancellation during admission, cancellation after approval, and two simultaneous copies. The offscreen expiry check still applies after approval.

## New finding

- **Low — The expiry contract omits the documented clock-rollback exception.** `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:4–13` still unconditionally forbids a write after the history event expires, while `openspec/changes/pass-release-candidate-review/design.md:77–87` documents a temporary difference between the page and worker deadlines. If the page sends a copy with 100 ms left, the wall clock steps backwards during a 50 ms delivery delay, and the clipboard becomes ready 120 ms after the page's sample, the event can already be expired in history while the worker and offscreen still allow the copy. This is a specification gap even within the accepted in-transit case in PRIV-05; the separate pre-dispatch issue is already tracked as PRIV-13. State the exception and its agreed bound in the requirement and expiry scenario.

## Verification and limits

143 tests passed across the five focused extension suites: worker copy tracking, background services, connector automatic copy, delivery history, and offscreen. Unchanged wire-protocol and pairing paths were not re-reviewed. Android tests, real Chrome clipboard behavior, device reboot, suspend and interoperability were not exercised. Host, installer and cryptography were outside this pass.

Verdict: 0 critical, 0 high, 0 medium, 1 low
