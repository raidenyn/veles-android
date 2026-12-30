# Round 7: protocol

Reviewed `a66e11d5..dd661a5b`.

- **PROTO-07 — fixed.** The expiry requirement bounds the effect of a wall-clock rollback to the interval from the page's lifetime sample to worker receipt. The scenario now excludes rollbacks in that same interval before asserting that expiry leaves the clipboard unchanged and shows no failure. This matches D6 and addresses the round 6 counterexample. See `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:10–16`.
- **New findings:** None.
- **Limits:** Static review of the expiry wording; the diff changes only the scenario. No tests rerun.

Verdict: 0 critical, 0 high, 0 medium, 0 low
