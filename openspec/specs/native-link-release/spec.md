# native-link-release Specification

## Purpose

When the native host treats the link to a phone as released, and so lets that phone be connected again, how it reports
the result of a connect, and how much it keeps about links.

## Requirements

### Requirement: A link is released only by a native completion
The native host MUST keep a phone's address reserved until the release of its link is observed. On macOS only a native
completion counts: the acknowledged disconnect, the disconnect event, a failed connect, or the state callback of the
requirement *A radio power-off releases the links it ended*. A state query, an elapsed time or an error of the host's own
request MUST NOT count.

#### Scenario: No completion arrives
- **WHEN** a link ends and macOS gives no native completion for it
- **THEN** no release is announced, and a new `connect` to that phone is answered `busy` with stage `already_connected`

#### Scenario: The disconnect request fails while the radio is off
- **WHEN** the disconnect request is refused because the adapter is unavailable, and no state callback came
- **THEN** the link does not count as released

### Requirement: A connect that was never issued reserves nothing
When a `connect` ends before the host handed it to macOS, the host MUST treat its link as released.

#### Scenario: The radio was already off
- **WHEN** a `connect` is refused inside the host because the radio is already off
- **THEN** the link counts as released, and the phone can be connected again

### Requirement: A radio power-off releases the links it ended
On macOS a callback of the Bluetooth central that reports a state below powered-on MUST count as the native completion of
every link and pending connect that was issued before that callback. It MUST NOT count for a connect that was issued
after it. The state MUST be the one that the callback itself delivers.

#### Scenario: Two phones are connected and the radio goes off
- **WHEN** two phones are connected, Bluetooth is turned off, and macOS reports a disconnect for only one of them
- **THEN** both links are released

#### Scenario: A connect is pending and the radio goes off
- **WHEN** a `connect` is pending and Bluetooth is turned off
- **THEN** the `connect` fails, its link is released, and the phone can be connected again after the radio is back

#### Scenario: The callback comes after the disconnect request was refused
- **WHEN** the disconnect request is refused first and the state callback arrives within the time for the release
- **THEN** the link is released

#### Scenario: The radio was off before the connect
- **WHEN** Bluetooth was turned off and on, a phone is connected after that, and its disconnect is not acknowledged
- **THEN** the earlier callback does not release the link, and the phone stays reserved

### Requirement: Phones come back after Bluetooth is off and on
On macOS every paired phone that was connected and is still in reach MUST be connected again after Bluetooth is turned
off and on, without a user action and without a new host process.

#### Scenario: Two links
- **WHEN** two phones are connected and Bluetooth is turned off and on
- **THEN** both phones are connected again without a user action, on the same host process

#### Scenario: During a pairing search
- **WHEN** two phones are connected, a pairing search runs, and Bluetooth is turned off and on
- **THEN** both phones are connected again without a user action, on the same host process

### Requirement: A link that the system reports as ended is released in every phase
On macOS the system's report that a link ended, or that a connect failed, MUST release that link in every phase from the
moment its connect was issued: while it connects, during discovery and subscription, while it is in use, and during the
release itself. The report MUST count with or without an error in it. It MUST NOT count for the link of another phone, nor
for a connect that was issued after the report.

#### Scenario: The phone ends the link during discovery
- **WHEN** a phone ends the link while the host discovers its service or characteristics
- **THEN** the `connect` fails, the link is released, and the phone can be connected again on the same host process

#### Scenario: The phone ends the link during the subscription
- **WHEN** a phone ends the link while the host waits for the answer to its subscribe request
- **THEN** the `connect` fails, the link is released, and the phone can be connected again on the same host process

#### Scenario: The phone ends the link during the release
- **WHEN** the host has asked for a disconnect, and the system reports that the phone ended the link
- **THEN** the link is released

#### Scenario: Another phone's link ends
- **WHEN** the system reports the end of one phone's link, and the disconnect of a second phone is not acknowledged
- **THEN** the second phone's link does not count as released, and a new `connect` to it is answered `busy` with stage `already_connected`

#### Scenario: The report belongs to an earlier link
- **WHEN** a phone ended a link, was connected again after that, and the disconnect of the new link is not acknowledged
- **THEN** the earlier report does not release the new link, and the phone stays reserved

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
