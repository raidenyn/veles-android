## MODIFIED Requirements

### Requirement: Acknowledgements change nothing on the phone
The phone MUST accept an `event_ack` that carries its own installation id, whatever the event id, and MUST NOT
remove, extend or alter an event because of it. Its only effect is that it settles a push of the same event on the same
session. An `event_ack` with another installation id MUST end the session.

#### Scenario: Acknowledged event is pulled again
- **WHEN** a client acknowledges an event and pulls again before it expires
- **THEN** the event is returned again with the same id

#### Scenario: Unknown event id
- **WHEN** a client acknowledges an event id the phone never sent
- **THEN** nothing changes and the session stays open

#### Scenario: Another phone's id
- **WHEN** an `event_ack` carries an installation id that is not this phone's
- **THEN** the session ends

### Requirement: Failures stay within one session
A malformed or missing answer, or an `app_error` instead of an answer, MUST end only the session it belongs to.
An answer is missing when none arrives within 10 seconds. On a session that has sent no `event_ack`, Chrome MUST then
show an error and MUST NOT reconnect to that phone automatically. After an `event_ack` the silence may follow a lost
record, so the pull is interrupted, MUST NOT count as failed, and Chrome MUST reconnect automatically.
When the link is lost during a pull, or a record that cannot be opened at its place in the sequence
ends the session, the pull is interrupted and MUST NOT count as failed, and Chrome MUST reconnect automatically. Sessions and stored events
of other phones MUST NOT change.

#### Scenario: Two phones, one malformed answer
- **WHEN** two phones are connected and one sends a malformed answer
- **THEN** that phone's session ends, and the other can still pull

#### Scenario: Phone answers with an error
- **WHEN** the phone answers a pull with `app_error`
- **THEN** the session ends, an error is shown and no automatic reconnect starts

#### Scenario: No answer
- **WHEN** 10 seconds pass without an answer to a pull on a session that acknowledged nothing
- **THEN** the session ends, an error is shown and no automatic reconnect starts

#### Scenario: No answer after an acknowledgement
- **WHEN** an acknowledgement was lost and the user asks for a refresh before the phone repeats the push
- **THEN** the session ends without the error for a failed pull, and Chrome reconnects and pulls

#### Scenario: Link lost during a pull
- **WHEN** the link drops while a pull is unanswered
- **THEN** Chrome reconnects as it does for any lost link, and the new session pulls

#### Scenario: Gap found by a pull answer
- **WHEN** a push was lost, the user asks for a refresh, and the answer shows the gap in the sequence
- **THEN** the session ends without the error for a failed pull, and Chrome reconnects and pulls

### Requirement: The result is visible per phone
The connector MUST show, for each connected phone, whether its last pull is running, returned codes, found none,
or was blocked by the delivery policy, or that a push brought a new code since then. A blocked result MUST be worded differently from an empty one and MUST
say how to make the phone eligible.

#### Scenario: Blocked is not empty
- **WHEN** one phone answers with a policy report and another with an empty list
- **THEN** the first row says that the phone does not share codes in its current state, and the second says there are no recent codes

#### Scenario: Push after an empty pull
- **WHEN** a phone's last pull found no codes and it then pushes one
- **THEN** its row no longer says that there are no recent codes, and says that a new code was received

### Requirement: Production extension builds stay unpaired while Gate B is open
While the Gate B evidence is not accepted, a production build of the extension MUST NOT offer a way to pair. An
automated check MUST fail when it does. Release builds of the Android app MAY pair, answer pulls and
push events before acceptance (owner decisions, 2026-12-24).

#### Scenario: Pairing panel in a production bundle
- **WHEN** the production extension bundle contains a pairing panel
- **THEN** the bundle check fails
