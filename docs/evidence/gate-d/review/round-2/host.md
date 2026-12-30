# Round 2 — native host and connector port

Reviewed `63d39d6b..ebc45f56` for the native host, vendored Bluest patch and extension port.

## Earlier findings

| Finding | Verdict | Evidence |
| --- | --- | --- |
| HOST-01 | rejection accepted | The [RFC event table](docs/rfcs/2026-08-21-otp-external-devices.md#L706) requires release of the handle. The [protocol clarification](protocol/docs/veles-v1.md#L1957) distinguishes that from release of the native link. `a_slow_link_release_never_gates_another_link_and_fences_only_its_own_target` in [winrt_traces.rs](native-bridge/host/tests/winrt_traces.rs#L212) checks immediate replies, a same-target `busy` while release is pending, and reconnect after release. |
| HOST-02 | fixed | [`LinkShared::note`](native-bridge/host/src/winrt.rs#L542) sends `Command::Fail` only on the first rejection. `a_flood_at_a_pending_link_queues_one_failure_and_ends_it_once` in [winrt_traces.rs](native-bridge/host/tests/winrt_traces.rs#L479) checks one wake, one terminal and progress on another link. |
| HOST-03 | fixed | The [delegate records connect success before broadcasting](native-bridge/host/vendor/bluest/src/corebluetooth/delegates.rs#L190), and the [host waits on that record](native-bridge/host/src/macos.rs#L541). `a_connect_after_the_issue_is_the_result` and `a_thousand_other_links_change_nothing` in [macos_link.rs](native-bridge/host/tests/macos_link.rs#L825) check wakeup and isolation in the portable ledger; discovery traffic does not feed that ledger. |
| HOST-04 | fixed | The [finish guard forgets the released link before removing the target fence](native-bridge/host/src/macos.rs#L496). `released_links_leave_no_record` in [macos_link.rs](native-bridge/host/tests/macos_link.rs#L918) cycles 1,500 IDs; `a_newer_connect_keeps_the_record` checks that an older mark cannot remove the current entry. |
| HOST-05 | fixed | [port.ts](web-extension/src/connector/port.ts#L514) checks the port generation first, then validates a late error against the retained request kind and handle. The [late-error tests](web-extension/test/connector/port.test.ts#L998) cover wrong versions, wrong or extraneous handles, unknown fields, duplicates and an earlier port. |

## New findings

1. **Low — macOS loses the native connect failure classification.** [delegates.rs](native-bridge/host/vendor/bluest/src/corebluetooth/delegates.rs#L286) reports `didFailToConnect` to the ledger as an end without the error kind, and [macos.rs](native-bridge/host/src/macos.rs#L552) maps every such end to retryable `gatt_connect`. For example, `CBError::ConnectionTimeout` previously went through [Bluest's error mapping](native-bridge/host/vendor/bluest/src/corebluetooth/error.rs#L28) and [the host classifier](native-bridge/host/src/macos_map.rs#L222) to `setup_timeout`; the new path reports a generic GATT failure. `OperationNotSupported` similarly loses its non-retryable `le_unsupported` result. Preserve the bounded error kind through the reliable callback path.
2. **Low — macOS can issue a connect after cancellation is already set.** [macos.rs](native-bridge/host/src/macos.rs#L535) calls the native issue path before polling the biased cancellation branch. If shutdown sets the cancellation flag after device lookup returns but before this step, the host starts a connect and then cancels it. The earlier path checked cancellation before polling the issuing future. The new path can leave an otherwise unnecessary pending link awaiting native release, withholding orderly shutdown completion if CoreBluetooth never acknowledges it. Restore the cancellation check before issuing the connect.

## Verification and limits

Passed: 99 offline Rust tests across `admission`, `macos_link` and `winrt_traces`; 53 connector-port tests; offline cross-target `cargo check` for `aarch64-apple-darwin` and `x86_64-pc-windows-msvc`; vendored patch verification; scoped `git diff --check`. The two new findings are from source inspection.

No devices or installed Chrome were used for this review. CoreBluetooth delegate delivery under live scanning, WinRT callback scheduling, physical release timing and installed Native Messaging behavior were not exercised. Other extension modules, installer behavior and the Veles record/cryptographic protocol were outside the assigned scope.

Verdict: 0 critical, 0 high, 0 medium, 2 low
