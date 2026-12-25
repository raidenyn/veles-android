## ADDED Requirements

### Requirement: Debug-only record loss
A debug phone build MUST have a shell-only command that drops exactly one record: the next outgoing `push_event`, or the
next incoming `event_ack`. For a dropped push the transport MUST report success, as after a loss in the radio. The command
MUST choose the record by its type only, MUST log one line when it is armed and one when it dropped a record, and MUST change no
other record. It MUST be absent from release builds.

#### Scenario: Push dropped
- **WHEN** the command armed a push loss and a new OTP arrives
- **THEN** the first push does not reach Chrome, the phone keeps it unanswered, and the next records are untouched

#### Scenario: Acknowledgement dropped
- **WHEN** the command armed an acknowledgement loss and Chrome acknowledges a push
- **THEN** the phone does not see that acknowledgement

#### Scenario: Release build
- **WHEN** the release guard inspects the minified APK
- **THEN** it finds neither the command nor its class

## MODIFIED Requirements

### Requirement: Strict client parsing and acknowledgement
In the Chrome development build the connector's production handler MUST parse each pushed synthetic event
strictly per §8.1, merge it and send its one `event_ack`. The probe MUST only observe the push for its
readout and MUST send nothing. If an event violates a §8.1 bound, Chrome MUST reject the record and end
the session. The debug-only `pull()` and `pullAll()` MUST use the
connector's production pull, with its validation, merge and acknowledgements. `pullAll()` MUST return the
0..5 events of the answer. `pull()` MUST reject its call unless the answer holds exactly one event. Both
MUST reject their call when the phone's policy blocks delivery. For an event that is not synthetic they
MUST hide the code, merchant and amount. The production extension bundle MUST NOT contain `pullAll`.

#### Scenario: Malformed synthetic event
- **WHEN** a pushed event exceeds a §8.1 bound
- **THEN** Chrome rejects it, ends the session, and shows nothing in the readout

#### Scenario: Multi-event pull
- **WHEN** `pullAll()` receives a `pull_events` record with five valid events
- **THEN** Chrome returns five parsed events and sends five matching `event_ack` records

#### Scenario: Empty history
- **WHEN** `pullAll()` receives `event_count = 0`
- **THEN** Chrome returns no events and sends no acknowledgement

#### Scenario: One-event pull unchanged
- **WHEN** the one-event pull receives a valid record with a count other than one
- **THEN** its call is rejected and the session stays open

#### Scenario: Blocked pull
- **WHEN** `pullAll()` is answered with a policy report
- **THEN** its call is rejected with the policy name and the session stays open

#### Scenario: Real event
- **WHEN** `pullAll()` receives an event whose merchant or currency is not the synthetic one
- **THEN** it returns the event id and remaining lifetime with the code, merchant and amount hidden

#### Scenario: Malformed count
- **WHEN** `pullAll()` receives a record whose count is 6, or does not match the payload, or
  repeats an event id
- **THEN** Chrome rejects the whole record, sends no acknowledgement and ends the session

#### Scenario: Production bundle
- **WHEN** `bundle.test.ts` inspects the production bundle
- **THEN** it contains no `pullAll` code, found through a distinctive string or the
  development-guard marker so minification cannot hide it

#### Scenario: Bound violation in a multi-event pull
- **WHEN** one event in a `pullAll()` record exceeds a §8.1 bound
- **THEN** Chrome rejects the record and ends the session

#### Scenario: One acknowledgement per push
- **WHEN** the development build receives a valid synthetic push
- **THEN** Chrome sends exactly one `event_ack` and the readout shows the event
