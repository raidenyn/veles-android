## ADDED Requirements

### Requirement: A connect result is never lost
The native host MUST use the system's answer to a connect also when many other Bluetooth events arrive before it reads that answer. The
number of discovered devices MUST NOT change the result of a connect.

#### Scenario: Many devices nearby
- **WHEN** macOS reports that a phone is connected, and then reports more discovered devices than its event queue holds, before the host reads
- **THEN** the `connect` succeeds

#### Scenario: Radio turned off during the connect
- **WHEN** the radio is switched off while a connect waits
- **THEN** the `connect` fails with stage `radio_off`

#### Scenario: Phone ends the link during the connect
- **WHEN** the system reports a failed connect or the end of the link while the host waits
- **THEN** the `connect` fails with stage `gatt_connect`, and the link is released

### Requirement: Link events need bounded memory
What the native host stores for the events of a link MUST have a fixed limit, whatever number of events a device sends. A failure of a link MUST be
queued at most once for that link. When the release of a link is confirmed and no newer connect to that device was issued, the host MUST keep nothing about the
device. A failure of one link MUST NOT delay another link.

#### Scenario: Notifications before the subscription is complete
- **WHEN** a device sends many more notifications than the host stages while the subscription still waits
- **THEN** one failure is queued, the link ends once, and another link still works

#### Scenario: Many devices, one after the other
- **WHEN** the host connects to and releases more than 1000 different devices
- **THEN** its record of links is empty afterwards

#### Scenario: Newer connect to the same device
- **WHEN** the release of an old link is confirmed after a new connect to that device was issued
- **THEN** the record of the new link stays
