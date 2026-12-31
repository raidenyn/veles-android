## MODIFIED Requirements

### Requirement: Exact release permission set
The build MUST provide a check that fails when the merged release manifest requests a permission outside the recorded list or lacks one of it. The list MUST contain no Bluetooth scan, location or internet permission. The check MUST run wherever the release hook guard runs.

#### Scenario: Unchanged manifest
- **WHEN** the release hook guard runs on the unchanged application
- **THEN** the permission check runs too and passes

#### Scenario: Bluetooth and foreground-service permissions
- **WHEN** the recorded list is read
- **THEN** its only Bluetooth permissions are `BLUETOOTH_CONNECT` and `BLUETOOTH_ADVERTISE`, and its only foreground-service permissions are `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_CONNECTED_DEVICE`

#### Scenario: Added permission
- **WHEN** the application or a library adds a permission, such as `BLUETOOTH_SCAN` or `ACCESS_FINE_LOCATION`, to the merged release manifest
- **THEN** the check fails and names the permission

#### Scenario: Libraries that nothing uses
- **WHEN** the recorded list is read
- **THEN** it holds none of `WAKE_LOCK`, `ACCESS_NETWORK_STATE` and `RECEIVE_BOOT_COMPLETED`
