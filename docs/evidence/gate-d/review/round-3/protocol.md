# Round 3: protocol

Reviewed `ebc45f56..66294bb7` for Android pairing expiry and the rolling-budget wire text.

## Prior findings

- **PROTO-01 — fixed (round 2; unchanged).** The extension trust repository rejects a new enrollment at capacity without failing the store. The repository and connector regressions cited in `round2-protocol.md` are unchanged.
- **PROTO-02 — fixed (round 2; unchanged).** The Chrome and Kotlin buffer-erasure fixes and their boundary tests cited in `round2-protocol.md` are unchanged.
- **PROTO-03 / deep-sleep residual — fixed against the revised contract.** `android/app/src/main/java/me/nagaev/veles/sharing/SharingService.kt:116,702` wires screen-on and unlock to immediate cleanup of the overdue window. `SessionHostRoutingTest.a_wake_after_deep_sleep_erases_the_window_at_once` and `SharingServiceTest.screenOnAfterTheDeadlineEndsAWindowThatNothingRead` passed. The revised design and spec make screen-on or unlock the post-suspend trigger; a screen-off wake alone is outside that promise.
- **An old deadline can clear a replacement window's admission state — fixed.** `android/app/src/main/java/me/nagaev/veles/pairing/PairingWindow.kt:93` now runs the cleanup under the same lock as the generation check and window opening. `PairingWindowTest.no_new_window_opens_while_an_expired_one_is_cleared` and `PairingWindowTest.closeExpired_clears_nothing_for_a_replaced_window` passed.
- **The wire contract overstates reboot reset — not fixed (low).** `protocol/docs/veles-v1.md:348–353` now acknowledges one fallback but still implies that an available current boot count guarantees reset. `android/app/src/main/java/me/nagaev/veles/pairing/PairingBudgetStore.kt:33–43` also needs a saved boot count. If the log was saved without one, and the current boot count is readable after a reboot, prior charges can still count. The passing `PairingBudgetStoreTest.savedWithoutABootCount_countsWhenNotInTheFuture` demonstrates that case. The new wording also describes retention per charge, whereas an unverified record with any timestamp in the future is discarded as a whole.

## New findings and verification

No separate new findings; the remaining wording issues belong to the existing reboot-reset finding. Passed offline: 181 Node protocol tests, the contract-text check, and 75 targeted Android JVM tests across `PairingWindowTest`, `SessionHostRoutingTest`, `SharingServiceTest`, and `PairingBudgetStoreTest`.

No physical suspend, broadcast delivery, Android ART, live Chrome, native-host transport, or cross-device interoperability was exercised. Cryptanalytic assessment and exploit development were outside scope.

Verdict: 0 critical, 0 high, 0 medium, 1 low
