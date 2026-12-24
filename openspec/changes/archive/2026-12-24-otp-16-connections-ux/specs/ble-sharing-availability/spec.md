## ADDED Requirements

### Requirement: Blocked states are checked again
While the Home or the Connections screen is visible, the phone MUST check the sharing prerequisite again when the
screen returns to the front and when the Bluetooth adapter state changes. While the availability is `Starting` or
`Advertising` the check MUST change nothing. The check MUST NOT start sharing or change the preference.

#### Scenario: Bluetooth is back on
- **WHEN** the availability is `BluetoothOff`, Bluetooth is turned on and the screen is visible
- **THEN** the availability becomes `Disabled` and sharing does not start by itself

#### Scenario: Permission granted in the settings
- **WHEN** the availability is `PermissionRequired` and the user returns after granting the permission
- **THEN** the availability becomes `Disabled`

#### Scenario: Running
- **WHEN** the availability is `Starting` or `Advertising`
- **THEN** the check changes nothing

### Requirement: Result of the repeated check
A failing prerequisite MUST be published when sharing is enabled or a blocked state (`PermissionRequired`,
`BluetoothOff`, `Unsupported`) is already published. When no prerequisite fails, `PermissionRequired` and
`BluetoothOff` MUST become `Disabled`, and `Unsupported` and `Failed` MUST stay.

#### Scenario: One problem replaced by another
- **WHEN** the availability is `PermissionRequired`, the permission is granted and Bluetooth is off
- **THEN** the availability becomes `BluetoothOff`

#### Scenario: Sharing never used
- **WHEN** sharing is not enabled, the availability is `Disabled` and Bluetooth is off
- **THEN** the availability stays `Disabled`

#### Scenario: Result of a real attempt
- **WHEN** the availability is `Unsupported` or `Failed` after an advertising attempt and no prerequisite fails
- **THEN** it does not change
