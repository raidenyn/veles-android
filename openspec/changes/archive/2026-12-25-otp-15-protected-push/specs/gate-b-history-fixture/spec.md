## ADDED Requirements

### Requirement: An armed fixture holds real pushes back
While the fixture is armed, a debug phone MUST NOT push an event of the production buffer, neither a new one nor one that is
already queued. The local notification and the buffer MUST stay unchanged. After a disarm, events that arrive later MUST be
pushed again.

#### Scenario: OTP during a fixture run
- **WHEN** the fixture is armed, a computer is connected and a new OTP arrives
- **THEN** the computer receives no push of it, and the phone shows its own notification

#### Scenario: After a disarm
- **WHEN** the fixture is disarmed and a new OTP arrives
- **THEN** the computer receives its push
