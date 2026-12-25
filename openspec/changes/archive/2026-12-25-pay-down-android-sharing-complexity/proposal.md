## Why

Six functions of the Android sharing package score above the repository's cognitive complexity limit of 15, up to 56. They hold the Bluetooth transport and session logic, where a missed branch can lose a one-time code or keep a dead link. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions into private functions of the same class, with no behaviour change:

| Function | Score today |
|---|---|
| `SharingGattServer.<object>.onCharacteristicWriteRequest` | 56 |
| `SharingGattServer.<object>.onNotificationSentOnMain` | 40 |
| `SessionHost.handleStep` | 24 |
| `SharingGattServer.<object>.onDescriptorWriteRequest` | 20 |
| `GattTransport.receive` | 18 |
| `SharingGattServer.<object>.onConnectionStateChange` | 16 |

- Add four unit tests for branches that move and have no direct test today.
- Remove the six entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: `SharingGattServer.kt`, `SessionHost.kt` and `GattTransport.kt` in `android/app/src/main/java/me/nagaev/veles/sharing/`, and `SharingGattServerTest.kt`.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to an API, the wire protocol, a dependency, a permission or stored data.
