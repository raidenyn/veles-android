## MODIFIED Requirements

### Requirement: Remembered phones reconnect without a user action
When the Native Bridge becomes ready, and when Bluetooth works again after the page showed that it did not, the page MUST try to connect every remembered phone that has a
saved address, at most three times per phone and up to three times more after the refusal of an old link, and MUST run at most one connect per phone at a time. It MUST NOT do so for a phone
that the user disconnected on this page, or whose last pull failed, until the user connects or pairs it again. A
Native Bridge that keeps ending MUST NOT be restarted more than three times in a row without a success in between:
an authenticated phone, a search that the user started, or 60 seconds of an open port.

#### Scenario: Page is opened
- **WHEN** the page opens, the bridge is ready and two phones with a saved address are in reach
- **THEN** both connect and are asked for their codes without a click

#### Scenario: User disconnected a phone
- **WHEN** the user disconnects a phone and the bridge restarts afterwards
- **THEN** that phone is not connected until the user chooses Connect

#### Scenario: Bridge ends during every connect
- **WHEN** the bridge answers `hello` and ends each time a phone is being connected
- **THEN** it is restarted three times and then stays closed with an error and Retry

#### Scenario: Connect during an automatic attempt
- **WHEN** the user chooses Connect while an automatic connect to that phone is in flight
- **THEN** no second connect is sent, and the result of the running one counts as the result of the click

### Requirement: An error about one phone stays with that phone
A connect or a disconnect that gets no answer or fails, and a connect that a connection limit refuses, MUST show on the
row of that phone with the next step, except the refusal of an old
link in an automatic reconnect. A phone whose connection the bridge ends because a send got no answer MUST be
reconnected like after any lost connection, and its row MUST show that; an unanswered pull keeps the rule of the
`otp-protected-pull` capability. None of these MUST disable an action of another phone, the
search or the pairing, or show as a failure of the bridge. When a phone does not answer or cannot be
connected, the text MUST also say that a phone connects to at most eight devices.

#### Scenario: A request for one phone gets no answer
- **WHEN** the connect or the disconnect for one of two phones times out
- **THEN** the row of that phone names the problem and the next step, and every action of the other phone stays enabled

#### Scenario: No room for another connection
- **WHEN** a connect is refused because the connection limit is reached
- **THEN** the row of that phone says to disconnect a phone first, and the page shows no failure of the bridge

#### Scenario: A send gets no answer
- **WHEN** a send to one of two connected phones gets no answer and the bridge ends that connection
- **THEN** the row of that phone shows the reconnect, no failure of the bridge shows, and the other phone stays connected

#### Scenario: The limit refused a device chosen in a search
- **WHEN** a phone without a saved address was refused because of the limit, and the user chooses Connect again
- **THEN** the page searches for it

#### Scenario: The bridge itself fails
- **WHEN** the bridge ends or does not answer its start
- **THEN** the page shows the failure for the whole page, as before

## ADDED Requirements

### Requirement: The first refusal in an automatic reconnect means an old link
The system can keep a link of an earlier page or bridge open, and a phone refuses a new session on it and closes it.
So when a phone rejects the session of an automatic attempt, for the first time since the bridge became ready, the
page MUST show no failure for it, MUST keep the row reconnecting, and MUST start the three
attempts anew, the first after 5 seconds. A later rejection, and a link that fails authentication in another way, MUST
count and show as any failed attempt.

#### Scenario: Bridge is killed while a phone is being connected
- **WHEN** the bridge is killed during a connect, the system keeps the links to two phones up, and each phone refuses the first session that reaches it
- **THEN** both rows stay reconnecting without advice to remove the phone, and both phones connect without a click

#### Scenario: Phone refuses again
- **WHEN** a phone rejects the session of an automatic attempt for the second time since the bridge became ready
- **THEN** the row says that the phone could not be verified, and the attempt counts as one of the three

#### Scenario: Refusal answers a click
- **WHEN** the user chooses Connect while an automatic connect is in flight, and the phone refuses it
- **THEN** the row says that the phone could not be verified, as after any Connect

#### Scenario: Another phone answers at the address
- **WHEN** an automatic attempt reaches a phone that proves another identity
- **THEN** the attempt counts as one of the three, and none is added
