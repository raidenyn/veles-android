## MODIFIED Requirements

### Requirement: Synthetic event source
In debug builds, the phone MUST have a source of synthetic §8.1 events for the adb push. Each event
MUST carry a fresh random marker as the code, merchant `Veles synthetic`, amount 100 at scale 2,
currency `XTS`, and `remaining_lifetime` ≤ 600. The source MUST NOT answer `pull_request`: the
production pull handler answers it, or the Gate B fixture while that is armed. It MUST NOT read real
notifications or `OtpMessage` data, and MUST NOT serve as OTP-12's Gate B fixture or OTP-13's buffer.

#### Scenario: Pull round trip
- **WHEN** the connector sends `pull_request` in a `full` session with a debug phone whose
  fixture is not armed
- **THEN** exactly one record answers it, it comes from the production pull handler, and it holds no
  synthetic event

#### Scenario: No real data
- **WHEN** a real OTP is in the phone's buffer and the adb push command runs
- **THEN** the pushed event holds only synthetic values

#### Scenario: Armed fixture owns the pull
- **WHEN** the connector sends `pull_request` while the Gate B fixture is armed
- **THEN** exactly one `pull_events` record answers it and it comes from the fixture

### Requirement: Strict client parsing and acknowledgement
The Chrome development build MUST parse each pushed synthetic event strictly per §8.1, then send
`event_ack` carrying the phone installation id and the event id. If an event violates a §8.1 bound,
Chrome MUST reject the record and end the session. The debug-only `pull()` and `pullAll()` MUST use the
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

### Requirement: Visible debug readout
The development-channel connector MUST show the decoded synthetic event and the session id
prefix in a debug-only readout. The debug phone MUST log the same marker and event id to
logcat. This is the only exception to RFC safe observability, and it MUST be limited to debug
builds and synthetic data: an event that is not synthetic MUST NOT appear in the readout.

#### Scenario: Matching marker
- **WHEN** a synthetic event makes the round trip
- **THEN** the marker in the connector readout equals the marker in the phone's logcat line

#### Scenario: New session after reconnect
- **WHEN** the link drops and the probe runs again after reconnecting
- **THEN** the readout shows a different session id prefix

#### Scenario: Real event stays out of the readout
- **WHEN** a debug pull returns an event that is not synthetic
- **THEN** the readout does not show it
