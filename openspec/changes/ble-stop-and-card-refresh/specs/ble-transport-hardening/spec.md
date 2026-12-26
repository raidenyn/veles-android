## ADDED Requirements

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
