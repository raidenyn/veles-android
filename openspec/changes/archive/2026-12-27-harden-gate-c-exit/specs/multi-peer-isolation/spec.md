## ADDED Requirements

### Requirement: Waiting pairing messages are bounded
The extension MUST hold at most 16 unfinished messages of one pairing connection, the running one included. One more MUST end
that pairing as a lost link and MUST NOT affect another phone.

#### Scenario: A phone floods the pairing
- **WHEN** a 17th message arrives while 16 messages of that pairing are unfinished
- **THEN** that pairing ends, its keys are erased, and the session of another phone goes on
