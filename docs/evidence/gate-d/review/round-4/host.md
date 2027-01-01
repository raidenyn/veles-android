# Round 4 — native host and connector port

Reviewed `66294bb7..23f520e5` in the host area.

## Round 3 verdicts

1. **Native connect failure classification — fixed.** The CoreBluetooth delegate still delivers the mapped error kind (`native-bridge/host/vendor/bluest/src/corebluetooth/delegates.rs:290`), and the issued connect still classifies the ledger's result (`native-bridge/host/src/macos.rs:551`). `a_failed_connect_keeps_its_error_kind` and `a_failure_of_an_earlier_connect_is_not_carried_over` passed.
2. **Cancellation while a macOS connect waits on the queue — fixed.** The actual queued block checks live cancellation through `on_issue` before recording or starting the connect (`native-bridge/host/src/macos.rs:541`, `native-bridge/host/src/macos_link.rs:311`, `native-bridge/host/vendor/bluest/src/corebluetooth/adapter.rs:355`). If the callback vetoes the connect, the block returns no guard and there is no pending link to release. `a_cancellation_while_the_connect_is_queued_issues_nothing` passed; it exercises the portable hold and ledger, and the queue wiring was checked by inspection and cross-compilation. Cancellation after the in-block check still uses the issued connect's guard.

## New findings

No new host findings. On the shared D6 question: worker approval is a defensible cancellation commit point if the spec says so explicitly. The current spec still says a write MUST NOT happen after removal (`openspec/changes/pass-release-candidate-review/specs/otp-automatic-copy/spec.md:3–19`). If removal occurs while an approval is in flight, D6 allows a still-live code to be written and the spec reads as forbidding it. Refer this discrepancy to the extension review; it is outside the host count.

## Verification and limits

All 57 offline `macos_link` tests passed; the offline `aarch64-apple-darwin` host check, vendored patch check, and scoped `git diff --check` passed. No physical device or installed Chrome was used, so live CoreBluetooth timing was not exercised. WinRT and the connector port had no changes and were not re-tested. Installer, Android, protocol, and extension implementation were outside scope.

Verdict: 0 critical, 0 high, 0 medium, 0 low
