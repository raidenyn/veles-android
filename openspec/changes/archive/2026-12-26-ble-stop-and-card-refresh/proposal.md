## Why

When the user stops sharing, the computer or phone on the other side stays connected at radio level, because Android ignores a
disconnect from a GATT server that never registered its use of the link. The same happens to a refused client and to every
other disconnect that the phone starts. The document promises that Disable closes all links, and evidence of #120 shows it
does not. The cause is now known and a two-phone probe proved the fix (issue #208).

## What Changes

**Links started by a central**
- From: the phone asks for a disconnect, Android reports success and keeps the link.
- To: the phone registers its use of a link when the central turns on Veles notifications, so its disconnect and its close end the link. A central that was refused is disconnected when it tries that step.
- Reason: a stopped transport must not keep a radio link, and a refused client must learn that it was refused. Links of other apps stay untouched.
- Impact: non-breaking. A computer now sees the disconnect at once instead of finding a silent link.

**What Disable guarantees**
- From: the transport document says that the link can outlive the service.
- To: it says when the link ends and which links stay.

**The sharing card**
- No product change. #211 already refreshes the text. A test now covers the wiring, and the device run records it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ble-transport-hardening`: a new requirement that a disconnect started by the phone ends the link of a Veles central, and only of a Veles central.

## Impact

- `android/app/src/main/java/me/nagaev/veles/sharing/SharingGattServer.kt`: the hold of a link and the end of a refused one.
- Tests: `SharingGattServerTest`, `SharingLifecyclePhysicalTest`, a new instrumented `RecheckEffectTest`.
- `docs/otp-06-transport.md` and a new evidence folder.
- No new permission, dependency, protocol change or stored data.
