## Why

On macOS, when a phone ends the Bluetooth link while the native host is still setting it up, that phone stays refused as `already_connected` until Bluetooth is switched off or the host restarts. This was read in the code for #257 and is now reproduced on a Mac with a phone. macOS does report the end of the link, but the host drops the report and then waits for an answer that never comes.

## What Changes

**When the host sees that the system ended a link**
- From: only while it reads the notification stream, so after the setup.
- To: in every phase from the moment the connect is issued.
- Reason: during discovery and subscription the report was lost, and macOS does not answer a later disconnect request.
- Impact: non-breaking. The messages between browser and host stay the same.

Also:

- The vendored `bluest` reports each ended link and each failed connect from the CoreBluetooth callback itself.
- A link with no native completion stays refused, as before. The end of another phone's link, or of an earlier link, does not count.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `native-link-release`: adds that a link which the phone ends during setup is released, and which report counts for which link.

## Impact

- `native-bridge/host/src/macos_link.rs`, `native-bridge/host/src/macos.rs`, `native-bridge/host/tests/macos_link.rs`.
- `native-bridge/host/vendor/bluest`: three files that are patched already, with their provenance records.
- Documentation: the host README, evidence in `docs/evidence/otp-259-drop-in-setup/`.
- No new dependency. Windows, the browser extension, Android and the protocol do not change.
