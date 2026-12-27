## ADDED Requirements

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
