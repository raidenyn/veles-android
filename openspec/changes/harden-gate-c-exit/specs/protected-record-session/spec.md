## ADDED Requirements

### Requirement: Key erasure has a time limit
Within 1 second after a link loss or an explicit disconnect, each endpoint MUST have erased the keys of that session, also
when a storage or handler operation of the session has not returned. An operation that is still running MUST NOT be
cancelled by the erasure. After the erasure it MUST NOT send a record, open a record, or use a zeroed key for a
computation. Stopping sharing on the phone MUST return without waiting longer than this limit for a session.

#### Scenario: An operation hangs at the link loss
- **WHEN** the link is lost while a storage operation of the session does not return
- **THEN** the session keys are erased within 1 second, and nothing is sent when the operation returns later

#### Scenario: A confirmed removal ends late
- **WHEN** both sides confirmed a removal, the link is lost, and the deletion on the phone takes longer than 1 second
- **THEN** the deletion is completed and the phone reports that both sides removed the pairing

#### Scenario: An activation check meets the erasure
- **WHEN** the keys are erased between opening an activation record and checking its proof
- **THEN** the session ends and the incomplete trust record is kept

#### Scenario: Sharing is stopped while an operation hangs
- **WHEN** the user stops sharing while an operation of a session does not return
- **THEN** sharing stops within 1 second and all keys are erased

## MODIFIED Requirements

### Requirement: Vector and scenario conformance
Both engines MUST pass:
- the reconnect and record `crypto.json` fixtures listed in the archived OTP-09 design (D6)
- the executed `records.json`/`reconnect.json` scenarios pinned by id there
- the OTP-10 enrollment and recovery scenarios, pinned by id in `protocol/conformance/otp-10-scenarios.json`

Trace-validation negatives MUST stay in the OTP-02 runner, with their effects asserted as engine
behaviour. A scenario that is neither executed nor asserted so MUST name its phone and extension tests; none may be deferred.

#### Scenario: Deferred scenario listing
- **WHEN** the state-scenario suite runs
- **THEN** every scenario id is executed, asserted as engine behaviour, or names its tests, and none
  is silently skipped

#### Scenario: Expectation-stage trace as engine behaviour
- **WHEN** the engine replays the `st-neg-pull-authorized-while-record-pending` situation
- **THEN** it ends the session, erases keys and delivers no application record
