## MODIFIED Requirements

### Requirement: Search replaces an address that no longer works
The page MUST search and let the user choose the phone when the user chose Connect and the phone has no saved
address or did not connect at it, and when three automatic attempts failed. When the bridge becomes ready, it MUST
do the same for a phone whose setup is finished, that has no saved address, and that this page may connect by
itself. No search starts while Bluetooth is unavailable. A connect that a connection limit refused starts no search, and
neither do three automatic attempts of which the last was refused so. A search that starts by itself MUST NOT change a running
search or pairing; the row MUST then say to choose Connect. Connect chosen by the user MUST move a running search to
that phone, but MUST NOT interrupt a pairing. A chosen device
MUST be accepted as the phone only after authentication. A failed connect to one phone MUST NOT disable the search,
other phones or the pairing.

#### Scenario: Stale address
- **WHEN** the user chooses Connect and the phone does not answer at its saved address
- **THEN** the page searches, and choosing the right device connects the phone and saves the new address

#### Scenario: Wrong device chosen
- **WHEN** the user chooses a device that is not the wanted phone
- **THEN** authentication fails, the page says so, the search stays open and no stored data changes

#### Scenario: Bluetooth is unavailable
- **WHEN** three automatic attempts fail because Bluetooth is off
- **THEN** no search starts, and the page asks to turn Bluetooth on

#### Scenario: Second phone fails during a search
- **WHEN** a search for one phone runs and the automatic attempts to another phone fail
- **THEN** the running search stays as it is, and the other row says to choose Connect

#### Scenario: Connect during a search for another phone
- **WHEN** a search for phone A runs and the user chooses Connect for phone B, which has no saved address
- **THEN** the page searches for phone B, and choosing a device connects it as phone B

#### Scenario: No phone found
- **WHEN** a search runs and finds nothing
- **THEN** the page says that no phone was found yet and how to make the phone visible

#### Scenario: Failure reported as fatal
- **WHEN** the bridge reports that the phone could not be reached and marks this as not retryable
- **THEN** the search for that phone starts

#### Scenario: Refused by the connection limit
- **WHEN** the user chooses Connect, or the third automatic attempt runs, and the connection limit refuses the connect
- **THEN** no search starts, the saved address stays, and the row says to disconnect a phone first

## ADDED Requirements

### Requirement: An error about one phone stays with that phone
A connect or a disconnect that gets no answer or fails, and a connect that a connection limit refuses, MUST show on the
row of that phone with the next step. A phone whose connection the bridge ends because a send got no answer MUST be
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
