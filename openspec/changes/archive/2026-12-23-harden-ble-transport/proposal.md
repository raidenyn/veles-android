## Why

The review of the Android Bluetooth transport (OTP-06, PR #119) left findings that were deferred to issue #120. Five are still open in the code: an exported system receiver, copied callback data that is not erased on close, a late advertising success that is ignored, and two properties that only a manual inspection protects (the release permissions and the separation from real OTP code). #120 blocks the hardening gate #102, and the first protected OTP delivery should not start on top of them.

## What Changes

**Bluetooth state receiver**
- From: registered as exported
- To: registered as not exported; Bluetooth off still ends the service
- Reason: least privilege
- Impact: non-breaking

**Copied callback data on close**
- From: values that wait for the main looper when the server closes are left to the garbage collector
- To: they are overwritten with zeros and their budget is freed before close returns
- Reason: the values may carry protected records
- Impact: non-breaking, internal

**Advertising success after close**
- From: ignored
- To: the closed server stops its own advertisement and still publishes nothing
- Reason: no advertisement may outlive its server
- Impact: non-breaking

**New guards**
- The build fails when the merged release manifest requests any permission outside an exact list, or when the sharing service is exported or has another foreground type.
- A unit test fails when the transport packages and the rest of the app refer to each other outside an exact list.

**Evidence**
- Physical runs on two phones for Bluetooth off while connected, permission loss, stop while starting and process restoration, and a disposition for every item of #120.

## Capabilities

### New Capabilities
- `ble-transport-hardening`: receiver privilege, erasure of waiting callback copies, the release permission guard and the transport dependency boundary

### Modified Capabilities
- `ble-sharing-availability`: an advertising success that arrives after close now stops the advertisement

## Impact

- `android/app/src/main/java/me/nagaev/veles/sharing/`: `SharingService.kt`, `SharingGattServer.kt`, `IngressBudget.kt`, a new `PendingIngress.kt`
- `android/app/build.gradle.kts`: a new guard task that `releaseHookGuard` depends on; no workflow change
- Tests under `android/app/src/test` and `android/app/src/androidTest`
- `docs/otp-06-transport.md`, `docs/ci.md`, `docs/evidence/otp06-hardening/`, and with the archive `docs/dev/specs/ble-transport-hardening.mdx` and `docs.json`
- No protocol, storage, permission or dependency change
