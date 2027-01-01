# Round 4: protocol

Reviewed `66294bb7..23f520e5` for protocol contract changes and the requested D6 cancellation decision.

## Round 3 verdicts

- **PROTO-01 — fixed; unchanged.** The extension trust-store capacity check and its repository and connector regressions were untouched.
- **PROTO-02 — fixed; unchanged.** The Chrome and Kotlin buffer-erasure fixes and their boundary tests were untouched.
- **PROTO-03 / deep-sleep residual — fixed against the revised contract; unchanged.** Screen-on and unlock trigger overdue cleanup; screen-off wakes are outside the contract.
- **Old deadline clearing replacement-window state — fixed; unchanged.** The generation check and cleanup still run under the same window lock.
- **Wire contract overstates reboot reset — fixed.** `protocol/docs/veles-v1.md:348–354` now covers a missing boot count at either save or read and explains the whole-record discard when any saved timestamp is in the future. This matches `PairingBudgetStore.kt:33–43`. The contract-text check and the offline `PairingBudgetStoreTest` suite passed, including `unknownBoot` and `savedWithoutABootCount_countsWhenNotInTheFuture`.

## New finding

- **Low — D6's cancellation commit point is missing from the normative spec.** The worker's final approval is a reasonable commit point, and I accept the design decision. But `openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:3–19` still forbids a write after removal and says the clipboard does not change if the phone is removed while a copy waits. If the worker approves while the code is live, the user then removes the phone, and the still-unexpired approval reaches the offscreen document afterward, `web-extension/src/offscreen.ts:44–50` can still write. That matches D6 and contradicts the spec. Qualify the cancellation requirement and removal scenarios by the worker's approval; keep expiration checked at the write.

## Scope limits

Unchanged protocol paths were not re-reviewed. No physical reboot, suspend, live Chrome, native-host transport or cross-device interoperability was exercised. Installer and host diffs and the broader clipboard implementation were outside this pass. No cryptanalysis or exploit development was performed.

Verdict: 0 critical, 0 high, 0 medium, 1 low
