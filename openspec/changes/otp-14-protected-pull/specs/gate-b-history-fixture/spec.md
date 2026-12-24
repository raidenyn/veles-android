## MODIFIED Requirements

### Requirement: Debug-only five-record fixture
The debug Android build MUST provide a Gate B history fixture that keeps at most five synthetic
records in memory. A seed command MUST create exactly five records with fresh random markers,
merchant `Veles synthetic`, amount 100 at scale 2 and currency `XTS`, each with a fixed event id
and a lifetime taken from a command argument list of five integers in 1..600 (default five values
of 600). A list that is not exactly five values in range MUST be refused and MUST change nothing.
Each record's receipt epoch MUST be the seed's wall-clock seconds. A seed MUST replace only the history, MUST arm the fixture and MUST NOT affect a scheduled push; a separate disarm command MUST return answering to the production pull handler.
The fixture MUST NOT read notifications, `OtpMessage` data or the clipboard, MUST NOT persist
across a process restart and MUST NOT serve as OTP-13's buffer.

#### Scenario: Seed five records
- **WHEN** the seed command runs with the default lifetimes while the sharing service runs
- **THEN** the fixture holds five records, each with a distinct event id, and is armed

#### Scenario: Bad lifetime list
- **WHEN** the seed command runs with four values, or a value of 0 or 601
- **THEN** the command is refused, the history and armed state are unchanged and the refusal is logged

#### Scenario: Seed without a running service
- **WHEN** the seed command runs while no sharing service is running
- **THEN** it is refused and logged and nothing is armed

#### Scenario: Process restart
- **WHEN** the app process is killed and restarted
- **THEN** the fixture is unarmed and holds no records

### Requirement: One responder per pull
While armed, the fixture MUST answer `pull_request` with one `pull_events` record, and the
production pull handler MUST NOT answer. The choice between them MUST be made once per pull,
so a mode change during a pull never leaves a pull unanswered or answered twice. Disarm, a service
stop or a process restart MUST return answering to the production pull handler. The router MUST be absent when the installation identity is unavailable, and MUST log which component answered each pull. `event_ack` MUST go to the component that owns the id: an ack for a fixture-pushed event is logged by the fixture and an unknown id is the OTP2-REC-032a no-op.

#### Scenario: Two sessions, one reply each
- **WHEN** two authenticated sessions each send `pull_request` while armed
- **THEN** each receives exactly one `pull_events` record from the fixture

#### Scenario: Mode change during a pull
- **WHEN** a test seam flips the mode after the engine's `handles` check and before the router's `handle` call
- **THEN** the pull is answered exactly once by the component the router's single mode read selected, and the session stays open

#### Scenario: Ack routing
- **WHEN** a client acknowledges a fixture-pushed event, a history record and an unknown id
- **THEN** the first two are logged by the fixture and the third changes nothing and is not an error

#### Scenario: Disarm
- **WHEN** the disarm command runs
- **THEN** the next pull is answered by the production pull handler and any scheduled push is cancelled
