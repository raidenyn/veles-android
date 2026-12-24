# sharing-card-copy Specification

## Purpose
Which status lines the Desktop Sharing card on Home shows for each combination of the persisted sharing preference and the published availability. When sharing is enabled but the transport is not running and the availability is `Disabled` (for example after a package replacement, a restart or a system stop), the card says so plainly instead of showing the "does not share OTPs yet" availability line, which reads like a capability refusal. Every other combination keeps the lines the card has always shown, and the card has no control of its own except opening the Connections screen, which shows the same state lines.

## Requirements

### Requirement: Stopped transport line
When the sharing preference is enabled and the published availability is `Disabled`, the Desktop Sharing card MUST
show exactly one state line below its title: the stopped line. It MUST NOT show the `Disabled` availability line or
the "not running" line in that state. The Connections screen MUST show the same state lines as the card.

#### Scenario: Preference left on after a reinstall
- **WHEN** the app is replaced in place with sharing enabled, the new process has not started the
  service, and the card is shown with availability `Disabled`
- **THEN** the card shows only "Turned on, but not running. This can happen after an app update, a restart or the
  system stopping the app."

#### Scenario: Sharing was never enabled
- **WHEN** the sharing preference is not enabled and the availability is `Disabled`
- **THEN** the card shows only "Off"

### Requirement: Other card states keep their text
For every combination of the sharing preference and the published availability other than an enabled preference with
`Disabled`, the card MUST show the availability's own line, preceded by the "not running" line when the preference is
enabled and sharing neither starts nor runs. Each availability's own line is fixed by the scenario "Availability
lines". The card MUST have no control of its own except opening the Connections screen.

#### Scenario: Availability lines
- **WHEN** the card shows the availability's own line
- **THEN** that line is, by availability: `Disabled` "Off"; `Starting` "Starting…"; `Advertising` "On. Paired devices
  nearby can connect."; `Unsupported` "This phone can't share over Bluetooth."; `PermissionRequired` "The Nearby
  devices permission is missing."; `BluetoothOff` "Bluetooth is off."; `Failed` "The Bluetooth service stopped."

#### Scenario: Enabled and the start failed
- **WHEN** the preference is enabled and the availability is `Unsupported`, `PermissionRequired`,
  `BluetoothOff` or `Failed`
- **THEN** the card shows "Turned on, but not running." followed by that availability's own line

#### Scenario: Enabled and running
- **WHEN** the preference is enabled and the availability is `Starting` or `Advertising`
- **THEN** the card shows only that availability's own line

#### Scenario: Not enabled
- **WHEN** the preference is not enabled and the availability is any value other than `Disabled`
- **THEN** the card shows only that availability's own line

#### Scenario: All combinations
- **WHEN** the line mapping is evaluated for each of the 2 preference values and 7 availability values
- **THEN** exactly the combination of an enabled preference with `Disabled` yields the
  stopped line, and the other 13 yield the lines described above

### Requirement: Unreadable trust on the card
When the trust status is "re-pair required", the card MUST show, after its state lines, "Paired devices can't be read.
Open to fix this." It MUST NOT show that line otherwise.

#### Scenario: Trust store failure
- **WHEN** a trust-store failure was reported
- **THEN** the card shows the line below the state lines

#### Scenario: After a reset
- **WHEN** the user completed the reset
- **THEN** the line is gone

#### Scenario: Readable again
- **WHEN** the Connections screen read the devices successfully after a failure and no reset has failed
- **THEN** the line is gone
