## ADDED Requirements

### Requirement: A refused device is explained
While sharing is on and a device was refused because eight devices are connected, the Connections screen MUST say that
eight is the limit, that another device was refused, and that disconnecting one makes room. The text MUST be announced
politely to a screen reader. It MUST disappear when a connected device disconnects or sharing stops. It MUST NOT show an
address or a name of the refused device.

#### Scenario: Ninth device is refused
- **WHEN** eight devices are connected and a ninth is refused
- **THEN** the screen shows the limit and the next step, and the connected devices stay connected

#### Scenario: Room is available again
- **WHEN** one of the eight devices disconnects
- **THEN** the text disappears

#### Scenario: Sharing stops
- **WHEN** the text is shown and sharing stops
- **THEN** the text disappears, and it is not shown when sharing starts again
