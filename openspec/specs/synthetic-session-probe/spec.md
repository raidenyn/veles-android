# synthetic-session-probe Specification

## Purpose
The debug-only synthetic probe, trust injection, readout and production-bundle guards that let a real phone and Chrome exercise the transport with synthetic data.

## Requirements

### Requirement: Debug-only trust injection
Debug Android builds and development-channel extension builds MUST provide a hook that
exports the local installation id and identity public key. The same hook MUST install a
supplied peer record directly as `active`, bypassing the activation proofs. The installed
records MUST be ordinary trust records, and the unchanged handshake MUST authenticate
against them.

#### Scenario: Cross-install trust
- **WHEN** each side's exported identity is injected into the other side
- **THEN** a reconnect between them authenticates, and fixes class `full`

### Requirement: Trust injection is unreachable from web content
The Chrome injection hook MUST be reachable only from trusted extension contexts. It MUST
reject calls from web pages, from content scripts, and from any sender outside the
extension.

#### Scenario: Web content cannot reach the hook
- **WHEN** a web page or content script tries to call the injection hook
- **THEN** the call is rejected, and no trust record changes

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

### Requirement: Phone-initiated synthetic push
A debug adb command MUST send exactly one synthetic event as `push_event` over the currently
open `full` session while the Gate B fixture is not armed. If no such session is open, the
command MUST do nothing. While the fixture is armed the command MUST send nothing and MUST log
that the fixture owns pushes.

#### Scenario: Push round trip
- **WHEN** the adb push command runs while a session is open and the fixture is not armed
- **THEN** Chrome receives, parses and acknowledges one synthetic `push_event`

#### Scenario: No session open
- **WHEN** the adb push command runs with no open session
- **THEN** nothing is sent

#### Scenario: Armed fixture
- **WHEN** the adb push command runs while the fixture is armed
- **THEN** nothing is sent and the log says the fixture owns pushes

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

### Requirement: Release artifacts exclude test hooks
The release APK (after R8) and the production extension bundle MUST NOT contain the
trust-injection entry points, the probe handler, the debug readout, or the probe's
identifying strings. Automated guard tests on the built artifacts MUST enforce this.

#### Scenario: Release APK guard
- **WHEN** the release guard test inspects the minified APK
- **THEN** none of the hook classes, receivers or probe strings are present

#### Scenario: Production bundle guard
- **WHEN** `test:bundle` inspects the production extension bundle
- **THEN** none of the injection, probe or readout code or strings are present

### Requirement: Physical round-trip evidence
The change MUST record a physical run between a real phone and Chrome on both Windows and
macOS, performed through the homepc tools and adb. The results MUST go in a dated
`docs/otp-09-*.md` note that follows safe redaction. The note MUST record the commit, the
devices, the OS builds, the Chrome version, and pass or fail for each step.

#### Scenario: Evidence steps
- **WHEN** the evidence note is reviewed
- **THEN** for both Windows and macOS it shows, in order:
  1. trust injection
  2. authentication
  3. pull and ack
  4. adb push and ack
  5. an idle heartbeat
  6. a reconnect with a new session id
  7. revocation with the generic failure
  
  Each step has its observed result.

#### Scenario: Revocation in the physical run
- **WHEN** the injected trust record is removed on the phone and Chrome reconnects
- **THEN** Chrome shows the generic authentication failure and receives no protected data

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
