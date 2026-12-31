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

#### Scenario: Libraries that nothing uses
- **WHEN** the recorded list is read
- **THEN** it holds none of `WAKE_LOCK`, `ACCESS_NETWORK_STATE` and `RECEIVE_BOOT_COMPLETED`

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

### Requirement: A disconnect by the phone ends the link of a Veles central
When an admitted central writes the client configuration of the Veles notify characteristic, the GATT server MUST register its own use of that
link, once per link. Every later disconnect by the phone, and closing the server, MUST release that use, so that the platform ends the link
when no other app on the phone has registered its use.

#### Scenario: Registration
- **WHEN** an admitted central writes that configuration, also repeatedly
- **THEN** the server registers its use of the link exactly once, with a direct connect request

#### Scenario: New link of the same central
- **WHEN** the link ended and the central connects and writes that configuration again
- **THEN** the server registers its use of the new link

#### Scenario: User stops sharing
- **WHEN** a central has set up Veles notifications, no other app has registered its use of the link, and the user stops sharing
- **THEN** the central is told about the disconnect within 5 seconds

#### Scenario: Bluetooth turned off while the radio stays on
- **WHEN** a central has set up Veles notifications, no other app has registered its use of the link, and Bluetooth is turned off while the
  radio stays on for scanning
- **THEN** the central is told about the disconnect within 5 seconds

#### Scenario: Last record before a disconnect
- **WHEN** the phone sends a last record and then closes that link
- **THEN** the central receives the whole record before the disconnect

### Requirement: A central that was turned away learns it at setup
A central that the phone refused at the limit, or dropped before it wrote the configuration of the Veles notify characteristic, MUST be
disconnected when it writes that configuration on the same link. One refusal or drop MUST cause at most one such action, however often the
central writes.

#### Scenario: Refused at the limit
- **WHEN** a central connects while no slot is free and then writes that configuration
- **THEN** the server registers its use of the link and cancels it, and the central is told about the disconnect within 5 seconds

#### Scenario: Too late
- **WHEN** a central was dropped by the setup deadline and then writes that configuration on the same link
- **THEN** the server registers its use of the link and cancels it

#### Scenario: Link already gone
- **WHEN** the link of a central that was turned away has ended
- **THEN** the server keeps nothing about it, and a later connection of the central is admitted or refused as a new one

### Requirement: Links of other apps stay untouched
The GATT server MUST NOT register its use of a link before the central has written the configuration of the Veles notify characteristic.

#### Scenario: Central of another app
- **WHEN** a central connects to the phone, negotiates the MTU and never writes that configuration, while sharing is on
- **THEN** the server never registers its use, and the link still exists after the setup deadline

### Requirement: An unexpected sharing failure ends sharing only
A failure inside sharing that no other rule handles, a missing native library included, MUST end sharing with the failed
state and MUST NOT end the app process. The notification listener MUST go on. A failure that belongs to an earlier run of
sharing MUST NOT change the state of the current one. The failure's message MUST NOT be logged.

#### Scenario: Unexpected failure in a session
- **WHEN** code of a session throws an unexpected exception
- **THEN** sharing ends, the app shows the failed state, and a new bank message still gives a local notification

#### Scenario: The Bluetooth stack throws an unexpected exception
- **WHEN** a Bluetooth server call throws an exception that is not a permission failure
- **THEN** sharing ends with the failed state

#### Scenario: Late failure of an earlier run
- **WHEN** sharing was stopped and started again and a failure of the earlier run arrives
- **THEN** the current run goes on
