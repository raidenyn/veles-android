## ADDED Requirements

### Requirement: A connect waits for a link that the page closed
When the page closes a link to an address, a later connect to that address, also one for a pairing, MUST NOT be sent before that link ended and 5 seconds have passed since.
The row, or the pairing panel, MUST say meanwhile that the page is connecting or pairing. A connect to another address MUST NOT wait for it, and a link that the phone or the
radio ended MUST NOT cause a wait.

#### Scenario: Connect right after Disconnect
- **WHEN** the user disconnects a phone and chooses Connect one second later
- **THEN** the row says that it is connecting, the connect is sent when the 5 seconds have passed, and the phone is connected

#### Scenario: Other phone meanwhile
- **WHEN** the user disconnects phone A and at once chooses Connect for phone B
- **THEN** the connect to phone B is sent without a wait

#### Scenario: Pairing right after a try
- **WHEN** a try of a device failed authentication and the user submits a pairing code for the same device
- **THEN** the pairing connects when the 5 seconds have passed

#### Scenario: Link lost by the phone
- **WHEN** the phone ends the link
- **THEN** the first automatic attempt follows after its usual delay

### Requirement: The page notices that Bluetooth is back
While the page shows that the computer's Bluetooth is off or has no adapter, it MUST check again by itself, at most 30 seconds apart while its timers run on time.
When Bluetooth works again, the message MUST go away and every phone that this page may connect by itself MUST get a new round of automatic attempts
or, without a saved address, a search. A phone that the user disconnected MUST stay disconnected. The check MUST leave no scan running that nobody
asked for, MUST NOT disturb a connected phone, and MUST NOT run after the bridge closed. The page MUST NOT check for a missing permission or a missing
Bluetooth Low Energy support in this way.

#### Scenario: Bluetooth off and on
- **WHEN** the computer's Bluetooth is turned off until the page asks to turn it on, and is then turned on
- **THEN** the message goes away and the phone connects without a click

#### Scenario: Still off
- **WHEN** a check finds that Bluetooth is still off
- **THEN** the message stays as it is and the page checks again later

#### Scenario: Phone disconnected by the user
- **WHEN** the user disconnected a phone before Bluetooth went off and on
- **THEN** that phone stays disconnected

#### Scenario: User acts first
- **WHEN** Bluetooth is on again and the user's Connect succeeds before the next check
- **THEN** the other phones that the page may connect by itself get their new round too

### Requirement: The search list shows what the current search found
The list MUST show only devices that the latest scan of this search or pairing found, not counting a scan that only checks Bluetooth, and that are not the device of a connected phone, each one once, the newest first. A device that is being tried or was chosen stays in the list until it proved to be the phone. During the search for a
paired phone, an entry MUST say when it is being tried, when it is next, and when it did not connect. A search for a paired phone whose scan ended without the user's
Stop MUST close, and the row MUST then say to choose Connect.

#### Scenario: Second search
- **WHEN** a second scan finds a phone that the first scan had found too
- **THEN** the list shows it once

#### Scenario: Phone is connected
- **WHEN** a phone is connected, by a found device or by its saved address, and a scan finds it
- **THEN** the list does not show it

#### Scenario: Search runs out
- **WHEN** the scan reaches its time limit and the phone was not found
- **THEN** the search closes, and the row offers Connect and says to choose it

#### Scenario: User stops the search
- **WHEN** the user chooses Stop search
- **THEN** the list stays open for a choice, and the page tries no further device by itself

## MODIFIED Requirements

### Requirement: Remembered phones reconnect without a user action
When the Native Bridge becomes ready, and when Bluetooth works again after the page showed that it did not, the page MUST try to connect every remembered phone that has a
saved address, at most three times per phone, and MUST run at most one connect per phone at a time. It MUST NOT do so for a phone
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

### Requirement: Search replaces an address that no longer works
The page MUST search for the phone when the user chose Connect and the phone has no saved
address or did not connect at it, and when three automatic attempts failed. When the bridge becomes ready, it MUST
do the same for a phone whose setup is finished, that has no saved address, and that this page may connect by
itself. No search starts while Bluetooth is unavailable. A connect that a connection limit refused starts no search, and
neither do three automatic attempts of which the last was refused so.

During a search for a phone whose setup is finished, the page MUST try the found devices by itself: each one once per search, one at a time for the
whole page, the newest first, until the phone is authenticated. It MUST pass over a device whose address belongs to another remembered phone. It MUST stop trying when a
connection limit refuses a try, when Bluetooth or the bridge fails, and when the search ends or a pairing begins. A failed try MUST show only in the list. The user
MUST be able to choose a device at any time; the choice follows the try that runs, also when the scan ran out meanwhile. For a phone whose setup is not finished, and for the first pairing, the user chooses the device.

A search that starts by itself MUST NOT change a running
search or pairing, and MUST NOT start behind an open pairing panel; the row MUST then say to choose Connect. When the searched phone connected or the pairing panel was closed, the search for a
phone that waits so MUST start. A search that ended without a result MUST NOT start again by itself for this reason. Connect chosen by the user MUST move a running search to
that phone and, when it leads to a search, close a pairing panel that is finished, but MUST NOT interrupt a pairing. A device, chosen or tried,
MUST be accepted as the phone only after authentication. A failed connect to one phone MUST NOT disable the search,
other phones or the pairing.

#### Scenario: Stale address
- **WHEN** the phone has a new address and does not answer at the saved one
- **THEN** the page searches, tries the found devices, connects the phone without a choice and saves the new address

#### Scenario: Another phone is nearby
- **WHEN** the search finds a foreign phone and the known phone
- **THEN** the try of the foreign phone fails in the list only, the known phone is tried next and connects, and phones that are connected keep their links and codes

#### Scenario: User chooses during a try
- **WHEN** the user chooses a device while another one is being tried
- **THEN** the chosen device is next, and it is connected if the running try did not find the phone

#### Scenario: Wrong device chosen
- **WHEN** the user chooses a device that is not the wanted phone
- **THEN** authentication fails, the page says so, the search stays open and no stored data changes

#### Scenario: Bluetooth is unavailable
- **WHEN** three automatic attempts fail because Bluetooth is off
- **THEN** no search starts, and the page asks to turn Bluetooth on

#### Scenario: Second phone fails during a search
- **WHEN** a search for one phone runs and the automatic attempts to another phone fail
- **THEN** the running search stays as it is, the other row says to choose Connect, and its search starts when the first phone is connected

#### Scenario: Connect during a search for another phone
- **WHEN** a search for phone A runs and the user chooses Connect for phone B, which has no saved address
- **THEN** the page searches for phone B, a device that is tried or chosen from then on connects only as phone B, and a try for phone A that still runs does not use up its device

#### Scenario: Finished pairing panel is open
- **WHEN** the panel of a finished pairing is open and three automatic attempts to a phone fail
- **THEN** the panel stays, the row offers Connect and says to choose it, and Connect or closing the panel leads to a visible search

#### Scenario: No phone found
- **WHEN** a search runs and finds nothing
- **THEN** the page says that no phone was found yet and how to make the phone visible

#### Scenario: Failure reported as fatal
- **WHEN** the bridge reports that the phone could not be reached and marks this as not retryable
- **THEN** the search for that phone starts

#### Scenario: Refused by the connection limit
- **WHEN** the user chooses Connect, or the third automatic attempt runs, and the connection limit refuses the connect
- **THEN** no search starts, the saved address stays, and the row says to disconnect a phone first
