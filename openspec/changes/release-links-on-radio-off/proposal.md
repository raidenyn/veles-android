## Why

On macOS a paired phone can stay refused as `already_connected` after Bluetooth is turned off and on, until the user chooses "Reconnect". macOS reports a disconnect for at most one phone at a power-off, and the host waits for a report that never comes. The connector matrix of #127 failed on this.

## What Changes

**What counts as an observed release on macOS**
- From: only the OS acknowledging the disconnect, the delegate's disconnect event, or a failed connect.
- To: also the central's own state callback with a state below powered-on, when it came after the link's connect was issued.
- Reason: at a power-off macOS gives no other completion for the remaining links and pending connects.
- Impact: non-breaking. The messages between browser and host stay the same.

Also:

- A connect that was never handed to macOS holds nothing and no longer fences the phone.
- The vendored `bluest` gets two hooks: the state callback, and a hook that runs where the connect is issued.
- A link with no native completion stays fenced, as before.

## Capabilities

### New Capabilities
- `native-link-release`: when the native host treats a phone's link as released, and so lets the phone be connected again.

### Modified Capabilities

None.

## Impact

- `native-bridge/host/src/macos_link.rs`, `native-bridge/host/src/macos.rs`, `native-bridge/host/tests/macos_link.rs`.
- `native-bridge/host/vendor/bluest`: three more patched files, with their provenance records; `verify/check-vendored-patches.mjs` with its test and `native-bridge/host/scripts/test_build_contract.py`.
- Documentation: `docs/otp-07-connector.md`, `docs/reproducible-builds.md`, a page for the new specification, evidence of the Mac runs.
- No new dependency. Windows, the browser extension, Android and the protocol do not change.
