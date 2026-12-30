# Round 6: protocol

Reviewed `2ba1bedd..a66e11d5`.

- **PROTO-07 — not fixed (low).** The new sentence in `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:10–11` correctly states the accepted bound in D6 (`design.md:75–87`): the interval starts at the page’s sample, so it includes any pause before dispatch. `web-extension/src/delivery/history.ts:129–137` samples the remaining lifetime, `web-extension/src/connector.ts:3109–3118` sends it, `web-extension/src/background/automatic-copies.ts:44–48` caps the worker deadline, and `web-extension/src/offscreen.ts:9–15,43–50` checks both deadlines before writing. The expiry scenario at `spec.md:13–15` still unconditionally requires no write when the history event expires while waiting. With 100 ms left at sampling, a rollback and 50 ms to worker receipt, the copy can still be allowed at 120 ms even though the event has expired in history. Qualify the scenario with the documented exception.
- **New findings:** None.
- **Limits:** Static review of the spec change and the relevant clipboard deadline path. No tests rerun; unchanged wire protocol, pairing, cryptography and device behavior were outside this pass.

Verdict: 0 critical, 0 high, 0 medium, 1 low
