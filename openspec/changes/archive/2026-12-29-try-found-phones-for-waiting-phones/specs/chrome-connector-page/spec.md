## MODIFIED Requirements

### Requirement: Search replaces an address that no longer works
The page MUST search for the phone when the user chose Connect and the phone has no saved
address or did not connect at it, and when three automatic attempts failed. When the bridge becomes ready, it MUST
do the same for a phone whose setup is finished, that has no saved address, and that this page may connect by
itself. No search starts while Bluetooth is unavailable. A connect that a connection limit refused starts no search, and
neither do three automatic attempts of which the last was refused so.

During a search for a phone whose setup is finished, the page MUST try the found devices by itself: one at a time for the
whole page, the newest first, until the phone is authenticated. It MUST try them for the searched phone first and then, in the same search, for each phone that waits for its search and that
the page may connect by itself, also a device that was found before that phone began to wait. Each device MUST be tried at most once per search for each phone. A try for a waiting phone MUST NOT change
the search, its target or what the page says about the searched phone. For each phone the page MUST pass over a device whose address belongs to another remembered phone. It MUST stop trying when a
connection limit refuses a try, when Bluetooth or the bridge fails, and when the search ends or a pairing begins. A failed try for the searched phone MUST show only in the list, and one for a waiting phone nowhere; a full connection limit shows on the row of the phone that was tried. The user
MUST be able to choose a device at any time; the choice follows the try that runs, also when the scan ran out meanwhile, unless that try connected another phone through the chosen device. For a phone whose setup is not finished, and for the first pairing, the user chooses the device.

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
- **THEN** the running search stays as it is, the other row says to choose Connect, its row changes only while a device is tried for it, and its search starts when the first phone is connected

#### Scenario: The other lost phone returns
- **WHEN** two phones are lost, the search for the first one finds one device, that device fails as the first phone, and the second phone waits or begins to wait after that
- **THEN** the page tries the device as the second phone and connects it without a choice, and the first phone's search goes on and finds that phone when it returns

#### Scenario: No lost phone is found
- **WHEN** the devices that a search found failed for the searched phone and for every waiting phone
- **THEN** none of them is tried again in this search, the waiting rows say to choose Connect, and no failure is added to them

#### Scenario: Chosen device proves to be the waiting phone
- **WHEN** the user chooses a device for the searched phone while it is tried for a waiting phone, and the waiting phone connects through it
- **THEN** the choice is dropped without a failure, and the search for the searched phone goes on

#### Scenario: Connect during a search for another phone
- **WHEN** a search for phone A runs and the user chooses Connect for phone B, which has no saved address
- **THEN** the page searches for phone B, a device that is chosen from then on connects only as phone B, one that is tried is tried as phone B first and not as phone A, and a try for phone A that still runs does not use up its device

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

### Requirement: The search list shows what the current search found
The list MUST show only devices that the latest scan of this search or pairing found, not counting a scan that only checks Bluetooth, and that are not the device of a connected phone, each one once, the newest first. A device that is being tried or was chosen stays in the list until it proved to be the phone. During the search for a
paired phone, an entry MUST say when it is being tried as that phone, when it is next, and when it did not connect as that phone. A try for another phone that waits MUST show on that phone's row only. A search for a paired phone whose scan ended without the user's
Stop MUST close, and the row MUST then say to choose Connect.

#### Scenario: Second search
- **WHEN** a second scan finds a phone that the first scan had found too
- **THEN** the list shows it once

#### Scenario: Phone is connected
- **WHEN** a phone is connected, by a found device or by its saved address, and a scan finds it
- **THEN** the list does not show it

#### Scenario: Try for a waiting phone
- **WHEN** a device that failed as the searched phone is tried for a waiting phone
- **THEN** its entry still says that it did not connect, the text still says that the searched phone was not among the found ones, and the waiting phone's row says that it is connecting

#### Scenario: Search runs out
- **WHEN** the scan reaches its time limit and the phone was not found
- **THEN** the search closes, and the row offers Connect and says to choose it

#### Scenario: User stops the search
- **WHEN** the user chooses Stop search
- **THEN** the list stays open for a choice, and the page tries no further device by itself
