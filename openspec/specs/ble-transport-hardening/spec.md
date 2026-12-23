# ble-transport-hardening Specification

## Purpose
The limits the BLE transport keeps: a private Bluetooth state receiver, erasure of waiting callback
copies, a bounded ingress queue, the release permission guard and the transport dependency boundary.

## Requirements

### Requirement: Least-privilege Bluetooth state receiver
The sharing service MUST register its Bluetooth adapter state receiver as not exported. While the service runs, the adapter turning off MUST end the service with the availability `BluetoothOff`.

#### Scenario: Registration
- **WHEN** the sharing service starts
- **THEN** the receiver for `BluetoothAdapter.ACTION_STATE_CHANGED` is registered with the not-exported flag

#### Scenario: Bluetooth turned off
- **WHEN** the service is running and the user turns Bluetooth off
- **THEN** the availability becomes `BluetoothOff`, the GATT server is closed and the service stops

#### Scenario: No advertisement outlives the service
- **WHEN** Bluetooth is turned off and the radio stays on for scanning
- **THEN** no advertisement of the service remains registered after the service stopped

#### Scenario: Stop while the adapter turns off
- **WHEN** the user stops sharing while the adapter is turning off
- **THEN** the service stops once the adapter is off, with the availability `Disabled` and no advertisement left

#### Scenario: System broadcast reaches a non-exported receiver
- **WHEN** the adapter state changes on a supported Android version and a receiver is registered with the not-exported flag
- **THEN** the receiver gets the broadcast

### Requirement: Waiting callback copies are erased on close
Every copy of a Bluetooth callback value that waits for the main looper MUST be overwritten with zeros, and its ingress slot freed, before closing the GATT server returns. After close, no callback value MUST be copied. This MUST hold in every build type and with transport diagnostics off.

#### Scenario: Close with waiting values
- **WHEN** values from several peers were copied and wait for the main looper, and the server closes
- **THEN** every copy holds only zeros, no slot is in use, and no record is delivered when the looper runs afterwards

#### Scenario: Callback during or after close
- **WHEN** a value arrives after the server closed
- **THEN** it is refused without a copy

#### Scenario: Value already being processed
- **WHEN** the server closes while the main looper processes a value
- **THEN** that copy is overwritten when its processing ends, and its slot is freed exactly once

### Requirement: Bounded ingress payload
Copied callback values that wait for the main looper MUST be limited to 16 per peer, 8 peers and 512 bytes each, which is at most 65,536 payload bytes in total.

#### Scenario: Limits reached
- **WHEN** 8 peers each have 16 waiting values
- **THEN** a further value from any of them and any value from a ninth peer is refused without a copy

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

### Requirement: Private connected-device service in release
The same check MUST fail when the sharing service in the merged release manifest is exported, when its foreground type is not exactly `connectedDevice`, or when another service declares a foreground type.

#### Scenario: Changed sharing service
- **WHEN** the sharing service becomes exported or gets another foreground type
- **THEN** the check fails and names the attribute

#### Scenario: Another foreground service
- **WHEN** another service in the merged release manifest declares a foreground type
- **THEN** the check fails and names the service

### Requirement: Transport dependency boundary
A test MUST fail when production code in the transport packages (`sharing`, `session`, `pairing`, `trust`, `crypto`) refers to application code outside those packages that is not on a recorded list, or when other production code refers to a transport package outside that list. The list MUST NOT contain any OTP handler, OTP configuration or OTP message type.

#### Scenario: Current code
- **WHEN** the test runs on the unchanged sources
- **THEN** it passes and has checked at least one file of each transport package

#### Scenario: Transport uses OTP code
- **WHEN** a transport file refers to a type in `me.nagaev.veles.otp`, by import or by its full name
- **THEN** the test fails and names the file and the type

#### Scenario: OTP code uses the transport
- **WHEN** a file in `me.nagaev.veles.otp` refers to a transport package
- **THEN** the test fails and names the file and the type
