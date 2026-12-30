# Round 3 — native host and connector port

Reviewed `ebc45f56..66294bb7` for host and connector-port changes. No round 1 host finding was still open after round 2.

## Round 2 findings

1. **macOS loses the native connect failure classification — fixed.** The `didFailToConnect` delegate maps `NSError` through Bluest's existing error mapping before the broadcast (`native-bridge/host/vendor/bluest/src/corebluetooth/delegates.rs:290`). The ledger keeps the bounded kind for the current issue and the host classifies it (`native-bridge/host/src/macos_link.rs:270`, `native-bridge/host/src/macos_link.rs:392`, `native-bridge/host/src/macos.rs:556`). `a_failed_connect_keeps_its_error_kind` checks retryable `setup_timeout`, non-retryable `le_unsupported`, and the generic fallback; `a_failure_of_an_earlier_connect_is_not_carried_over` checks the issue boundary.
2. **Low — macOS can issue a connect after cancellation is already set — not fixed.** The guard handles cancellation already set when `cancel.is_set()` is read (`native-bridge/host/src/macos.rs:542`), but the synchronous dispatch may then wait for the serial CoreBluetooth queue (`native-bridge/host/vendor/bluest/src/corebluetooth/dispatch.rs:77`). If shutdown sets cancellation while that queue is busy, the queued block checks only radio state and starts the native connect anyway (`native-bridge/host/vendor/bluest/src/corebluetooth/adapter.rs:355`). The worker then has to cancel an avoidable pending connect and can withhold clean release if CoreBluetooth never acknowledges it. `a_cancelled_operation_issues_no_connect` passes a precomputed `true` to `LinkHold::issue`, so it does not cover cancellation while the dispatch is queued. Check live cancellation in the dispatched issue block before marking and starting the native connect, and cover cancellation between dispatch submission and execution.

## New findings

None beyond the residual in finding 2, counted once below.

## Verification and limits

Rust 1.98.0: all 56 offline `macos_link` tests passed and the offline `aarch64-apple-darwin` host check passed. The vendored patch check and scoped `git diff --check` passed. The cancellation race is from source inspection.

No device or installed Chrome was used; live CoreBluetooth callback and cancellation timing were not exercised. WinRT and connector-port code did not change and were not re-tested in this round. Installer, Android, extension delivery, and protocol changes were outside this review.

Verdict: 0 critical, 0 high, 0 medium, 1 low
