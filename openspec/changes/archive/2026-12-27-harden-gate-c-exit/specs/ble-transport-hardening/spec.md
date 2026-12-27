## ADDED Requirements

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
