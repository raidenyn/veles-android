# otp-protected-pull Specification

## Purpose

How a paired computer requests recent OTP events, what the phone answers, and how failures stay within one session.

## Requirements

### Requirement: One answer per pull request
In a `full` session the phone MUST answer each `pull_request` with exactly one record. It MUST evaluate the
delivery policy, the phone state and event expiry immediately before answering. When delivery is allowed the
answer MUST be `pull_events` with the 0 to 5 live events, each with its stable event id and its remaining
lifetime in whole seconds. When the policy blocks delivery the answer MUST be `phone_policy_state` with
`response_to_pull` set and the eligible flag clear. When sharing is disabled the phone MUST end the session
without an answer.

#### Scenario: Events available
- **WHEN** a paired computer pulls while two events are live and the policy allows delivery
- **THEN** the phone answers with one `pull_events` record holding those two events

#### Scenario: Nothing to send
- **WHEN** a paired computer pulls while no event is live and the policy allows delivery
- **THEN** the phone answers with `pull_events` and an event count of 0

#### Scenario: Policy blocks delivery
- **WHEN** the policy is `Unlocked only`, the phone is locked and one event is live
- **THEN** the phone answers with `phone_policy_state` only, and the record holds no event data

#### Scenario: Pull after unlock
- **WHEN** a blocked pull is followed by an unlock and a second pull before the event expires
- **THEN** the second answer holds the event with the same id and a smaller remaining lifetime

#### Scenario: Event expires between pulls
- **WHEN** an event has less than one second left when the phone evaluates a pull
- **THEN** the answer does not hold that event

#### Scenario: Sharing disabled
- **WHEN** a pull reaches the phone after sharing was disabled
- **THEN** the session ends and no event or policy record is sent

### Requirement: No OTP data without a trusted full session
The phone MUST NOT send event data or a policy report to an unknown, unauthenticated or revoked peer, or in any
session class other than `full`.

#### Scenario: Unknown peer
- **WHEN** a client whose identity the phone does not know tries to connect and pull
- **THEN** authentication fails with the generic rejection and no protected record is sent

#### Scenario: Record from an earlier session
- **WHEN** a pull request sealed for an earlier session arrives in a new session
- **THEN** the new session ends and no event data is sent

### Requirement: Acknowledgements change nothing on the phone
The phone MUST accept an `event_ack` that carries its own installation id, whatever the event id, and MUST NOT
remove, extend or alter an event because of it. An `event_ack` with another installation id MUST end the session.

#### Scenario: Acknowledged event is pulled again
- **WHEN** a client acknowledges an event and pulls again before it expires
- **THEN** the event is returned again with the same id

#### Scenario: Unknown event id
- **WHEN** a client acknowledges an event id the phone never sent
- **THEN** nothing changes and the session stays open

#### Scenario: Another phone's id
- **WHEN** an `event_ack` carries an installation id that is not this phone's
- **THEN** the session ends

### Requirement: Automatic and requested pulls
Chrome MUST send one `pull_request` when a `full` session opens, on a first connect and on every reconnect, and
one when the user asks for a refresh. It MUST keep at most one unanswered pull per session. It MUST NOT pull in
any other session class.

#### Scenario: Reconnect after a lost answer
- **WHEN** the link drops before Chrome receives the answer, and a new session opens
- **THEN** Chrome pulls again and receives the events that are still live

#### Scenario: Refresh during a pull
- **WHEN** the user asks for a refresh while a pull is unanswered
- **THEN** no second `pull_request` is sent

#### Scenario: Session that is not full
- **WHEN** an activation-recovery session opens
- **THEN** Chrome sends no `pull_request`

### Requirement: Strict answers
Chrome MUST validate a whole answer before it uses any part of it. It MUST end the session, keep nothing from
the record and send no acknowledgement when a `pull_events` record breaks a field bound, has a wrong length or
count, repeats an event id, names another phone, or arrives with no pull outstanding. The same applies to a
policy report whose eligible flag does not match its policy and state, and to a report that answers an
outstanding pull while it says the phone is eligible.

#### Scenario: One bad event
- **WHEN** an answer holds four valid events and one with a remaining lifetime of 601
- **THEN** no event is kept, no `event_ack` is sent and the session ends

#### Scenario: Event of another phone
- **WHEN** an answer holds an event with an installation id other than the authenticated phone's
- **THEN** no event is kept and the session ends

#### Scenario: Answer without a request
- **WHEN** `pull_events` arrives with no pull outstanding
- **THEN** no event is kept and the session ends

#### Scenario: Shared fixtures
- **WHEN** the event, `pull_events` and `phone_policy_state` cases of the shared encoding fixtures are decoded
- **THEN** each case is accepted with its expected fields or rejected as the fixture says

### Requirement: Acknowledge after merging
After it merged a valid answer, Chrome MUST send one `event_ack` for every event in it, including events it
already knew and events with a remaining lifetime of 0.

#### Scenario: Repeated events
- **WHEN** two pulls return the same two events
- **THEN** Chrome sends two acknowledgements after each answer

### Requirement: Policy notices do not answer a pull
A `phone_policy_state` without `response_to_pull` MUST NOT settle an outstanding pull. One with the flag set
while no pull is outstanding MUST be accepted and MUST change nothing.

#### Scenario: Notice before the answer
- **WHEN** a policy notice arrives between a pull request and its `pull_events` answer
- **THEN** the pull stays outstanding and the later answer settles it

#### Scenario: Stale report
- **WHEN** a policy report with `response_to_pull` arrives with no pull outstanding
- **THEN** the session stays open and the shown result does not change

### Requirement: Failures stay within one session
A malformed or missing answer, or an `app_error` instead of an answer, MUST end only the session it belongs to.
An answer is missing when none arrives within 10 seconds. Chrome MUST then show an error and MUST NOT reconnect to that phone automatically.
When the link is lost during a pull, Chrome MUST keep its normal automatic reconnect. Sessions and stored events
of other phones MUST NOT change.

#### Scenario: Two phones, one malformed answer
- **WHEN** two phones are connected and one sends a malformed answer
- **THEN** that phone's session ends, and the other can still pull

#### Scenario: Phone answers with an error
- **WHEN** the phone answers a pull with `app_error`
- **THEN** the session ends, an error is shown and no automatic reconnect starts

#### Scenario: No answer
- **WHEN** 10 seconds pass without an answer to a pull
- **THEN** the session ends, an error is shown and no automatic reconnect starts

#### Scenario: Link lost during a pull
- **WHEN** the link drops while a pull is unanswered
- **THEN** Chrome reconnects as it does for any lost link, and the new session pulls

### Requirement: A pull does not disturb a mutual removal
Chrome MUST NOT send a mutual removal request while a pull to that phone is unanswered, and MUST NOT send a pull
while a removal waits for its response.

#### Scenario: Removal during a pull
- **WHEN** the user removes a phone while a pull to it is unanswered
- **THEN** the removal request is sent after the pull has ended, and the removal completes

#### Scenario: Refresh during a removal
- **WHEN** a refresh is requested while a removal waits for its response
- **THEN** no `pull_request` is sent and the removal completes

### Requirement: The result is visible per phone
The connector MUST show, for each connected phone, whether its last pull is running, returned codes, found none,
or was blocked by the delivery policy. A blocked result MUST be worded differently from an empty one and MUST
say how to make the phone eligible.

#### Scenario: Blocked is not empty
- **WHEN** one phone answers with a policy report and another with an empty list
- **THEN** the first row says that the phone does not share codes in its current state, and the second says there are no recent codes

### Requirement: No OTP content outside the session and the page
Code, merchant and amount of a pulled event MUST NOT appear in a log, a diagnostic entry, a file, browser
storage or an error text on either side.

#### Scenario: Log and storage scan
- **WHEN** an event was pulled, and the phone's log, the app's files, the connector's diagnostics and the extension's storage are searched for its code and merchant
- **THEN** none of them contains either value

### Requirement: Production extension builds stay unpaired while Gate B is open
While the Gate B evidence is not accepted, a production build of the extension MUST NOT offer a way to pair. An
automated check MUST fail when it does. Release builds of the Android app MAY pair and answer pulls before
acceptance (owner decision, 2026-12-24).

#### Scenario: Pairing panel in a production bundle
- **WHEN** the production extension bundle contains a pairing panel
- **THEN** the bundle check fails
