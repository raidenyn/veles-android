# chrome-connector-page Specification

## Purpose

What the connector page of the Chrome extension offers: remembered phones, pairing, reconnecting, removal, Native Bridge
guidance, error wording, layout and accessibility.

## Requirements

### Requirement: Remembered phones are listed and told apart
The connector page MUST show one row per phone in the trust store with its name, its connection state and the result
of its last pull. The state MUST be one of: connected, connecting, reconnecting, searching, not connected, connected
without codes (a session that is not `full`), or setup not finished. When two phones have the same name, both rows
MUST show the first six bytes of their pairing fingerprint. A row MUST NOT show an installation id, a saved
Bluetooth address or a native handle.

#### Scenario: Two phones with one name
- **WHEN** two remembered phones are both called "Pixel 8"
- **THEN** each row shows its own short fingerprint, and the code cards of each phone show it too

#### Scenario: One phone is lost
- **WHEN** two phones are connected and the link to one of them ends
- **THEN** only that row changes its state, and the other phone can still be refreshed

#### Scenario: Incomplete pairing record
- **WHEN** the trust store holds a record in state `pending` and no pairing is running
- **THEN** its row says that setup is not finished and offers Connect, which tries to finish it without a code, and Remove

#### Scenario: Incomplete record that the phone does not know
- **WHEN** the user chooses Connect for a record in state `pending` and the phone does not know this computer
- **THEN** the page says to remove the phone here and to pair again

### Requirement: Actions of a phone row
A row MUST offer Connect while the phone is not connected and no search or pairing uses the bridge for it, Disconnect
while it is connected, Refresh codes while a `full` session is open and neither a pull nor a removal is running, and
Remove at any time except during a removal. An action that is not possible now MUST be hidden or disabled.

#### Scenario: Connected phone
- **WHEN** a phone has a `full` session and its last pull ended
- **THEN** its row offers Disconnect, Refresh codes and Remove, and not Connect

#### Scenario: Pull is running
- **WHEN** a pull to the phone is unanswered
- **THEN** Refresh codes cannot be used on that row, and still works on the row of another connected phone

#### Scenario: Bridge is missing
- **WHEN** the Native Bridge is missing
- **THEN** the rows stay visible, Connect cannot be used, and Remove works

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

### Requirement: Pairing from the page
The page MUST offer pairing in every build: search, choice of a device, entry of the six digits shown on the phone,
result. It MUST accept exactly six digits and MUST NOT connect before. After success it MUST show the fingerprint
with the request to compare it with the phone, and MUST connect to the phone. After a failure it MUST offer to try
again. The user MUST be able to cancel at every step before the result.

#### Scenario: Successful pairing
- **WHEN** the user chooses the phone and types the code that it shows
- **THEN** the page shows the same fingerprint as the phone, the phone appears in the list and its codes are pulled

#### Scenario: Wrong code
- **WHEN** the typed code differs from the one on the phone
- **THEN** the page says that pairing did not work and offers to try again, and no phone is added

#### Scenario: Not six digits
- **WHEN** the user submits five digits or a letter
- **THEN** the page asks for six digits and sends nothing

#### Scenario: First connect after pairing
- **WHEN** the bridge still releases the pairing link while the page connects to the new phone
- **THEN** the page waits and tries again, and shows no bridge error

### Requirement: The pairing code stays out of page state
The typed code MUST go only to the pairing exchange. It MUST NOT appear in a view model, a diagnostic entry, a log,
storage or an error text. The input MUST be emptied when the code is submitted, when pairing is cancelled and when
it ends.

#### Scenario: Search for the code after pairing
- **WHEN** a pairing ended, with or without success
- **THEN** the input is empty, and diagnostics, storage and page text do not hold the code

### Requirement: Removing a phone
Remove MUST ask for a confirmation. Then it MUST ask a connected phone to remove this computer, and MUST delete the
phone here whatever the phone answers. When the phone did not confirm, the page MUST say that the phone may still
list this computer. Removal MUST end every attempt to connect to that phone and a search for it.

#### Scenario: Connected phone
- **WHEN** the user confirms Remove for a connected phone and the phone answers
- **THEN** the phone and its codes are gone from the page, and the phone no longer lists this computer

#### Scenario: Phone out of reach
- **WHEN** the user confirms Remove for a phone that is not connected
- **THEN** the phone is deleted here, and the page says to remove this computer on the phone too

#### Scenario: Removal during automatic attempts
- **WHEN** a phone is removed while the page tries to reconnect it
- **THEN** no further attempt is made and no search for it starts

#### Scenario: Confirmation declined
- **WHEN** the user closes the confirmation without confirming
- **THEN** nothing changes

### Requirement: Reset only when trust cannot be read
The page MUST offer to reset this computer's pairing data only while the trust store is unusable. The offer MUST tell the
user to reload the page first, because a temporary failure looks the same. The page MUST ask for a
confirmation that says that every phone must be paired again. It MUST NOT reset without that confirmation.

#### Scenario: Trust store is healthy
- **WHEN** the trust store can be read
- **THEN** the page offers no reset

#### Scenario: Trust store is corrupt
- **WHEN** the trust store cannot be read and the user confirms the reset
- **THEN** pairing works again without reloading the page

#### Scenario: Temporary failure
- **WHEN** the trust store failed once and the user follows the advice to reload the page
- **THEN** the remembered phones are there again and nothing was reset

### Requirement: Bridge install and repair guidance
When the Native Bridge is missing or shares no API version with the extension, the page MUST say which of the two it
is, MUST name the package for the user's system, MUST link to the download page and MUST offer Retry. On a system
other than Windows or macOS it MUST say that the bridge is not available there. Retry MUST keep the remembered
phones and the live codes.

#### Scenario: Install, then retry
- **WHEN** the bridge is missing, the user installs it and chooses Retry without reloading the page
- **THEN** the bridge connects, the remembered phones are still there, and codes that were on the page stay until they expire

#### Scenario: Outdated bridge
- **WHEN** the bridge supports only another API version
- **THEN** the page says that an update is needed and does not say that the bridge is missing

### Requirement: Errors are specific and hold no secret
The page MUST word these cases differently: bridge missing, bridge outdated, bridge ended, Bluetooth off, no
Bluetooth adapter, Bluetooth Low Energy not supported, Bluetooth access denied, no phone found, phone did not
answer, phone could not be verified, phone does not share in its current state, no recent codes, and copy failed. An
error about one phone MUST name that phone. On Windows, after three failed connects to one phone in a row, its row
MUST add the hint that removing an old Bluetooth pairing of the phone in Windows can help. No error MUST contain a code, a merchant, an amount, a pairing code,
key material, an installation id or a native handle.

#### Scenario: Bluetooth is off
- **WHEN** a search or a connect fails because the radio is off
- **THEN** the page asks to turn Bluetooth on, and does not say that the phone did not answer

#### Scenario: One of two phones fails
- **WHEN** the user connects two phones and one cannot be verified
- **THEN** the error names that phone, and the other phone stays usable

#### Scenario: Old Bluetooth pairing in Windows
- **WHEN** the bridge runs on Windows and the third connect in a row to a phone fails
- **THEN** its row shows the hint, and the hint is gone after the next successful connect

#### Scenario: Unsupported system error
- **WHEN** the bridge reports a stage that the page has no text for
- **THEN** the page shows a general text with the next step and no raw record or handle

### Requirement: Usable on a narrow page, by keyboard and by screen reader
The page MUST work at a width of 320 CSS pixels without sideways scrolling. Every action MUST be reachable by
keyboard with a visible focus, have a target of at least 44 by 44 CSS pixels, and have a name that says which phone
or code it belongs to. Text MUST have a contrast of at least 4.5 to 1 in the light and the dark scheme. In forced colours, buttons, their
focus and the borders of cards MUST stay visible. An update
that the user did not cause MUST NOT move the focus, drop a text selection or reorder the focus. New codes MUST be
announced once, with the phone's name and without the code. When the element with the focus disappears, the focus
MUST move to the heading of its section.

#### Scenario: Update while a button has the focus
- **WHEN** the Copy button of a card has the focus and another phone delivers a code
- **THEN** the focus stays on that button

#### Scenario: Focused card expires
- **WHEN** the card with the focus expires
- **THEN** the focus moves to the heading of the recent codes

#### Scenario: New code
- **WHEN** a phone delivers one new code
- **THEN** the status line says that there is one new code from that phone, and does not contain the code

#### Scenario: Search opens by itself
- **WHEN** a search starts after three automatic attempts
- **THEN** the status line says so and the focus does not move

#### Scenario: Narrow page
- **WHEN** the page is 320 CSS pixels wide with two phones and five codes
- **THEN** nothing is cut off and the page does not scroll sideways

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

### Requirement: Only one connector tab owns the bridge
At most one connector page of a Chrome profile MUST own the Native Bridge, also after Chrome stopped and restarted the extension's service worker. Any other
connector page MUST NOT start a bridge and MUST say that the connector is open in another tab. When the owner's page is gone, the next connector page that opens MUST become the owner.

#### Scenario: Second tab
- **WHEN** a connector page owns the bridge and the user opens a second one
- **THEN** the owner's tab comes to the front, the second page says that the existing tab was focused, and no second bridge starts

#### Scenario: Worker was restarted and the browser has no Web Locks
- **WHEN** ownership is decided by the worker alone, the worker was restarted after the owner had received its grant, and a second page asks for the bridge while the owner lives
- **THEN** the worker refuses the second page

#### Scenario: Owner is gone
- **WHEN** the owner's tab was closed and the user opens a connector page
- **THEN** this page becomes the owner and starts the bridge

### Requirement: A second connector tab leads to the first one
A connector page that is not the owner MUST ask Chrome to bring the owner's tab, and the window that holds this tab now, to the front. This MUST also work after the service worker was
restarted. The page MUST say that the existing tab was focused only when Chrome confirmed it; else it MUST tell the user to use the existing tab.

#### Scenario: Worker was restarted
- **WHEN** Chrome stopped the service worker after the first page took the bridge, and the user opens a second page
- **THEN** the owner's tab comes to the front, the second page says that the existing tab was focused, and no second bridge starts

#### Scenario: Owner was moved to another window
- **WHEN** the user moved the owner's tab to another window and then opens a second page
- **THEN** the window that holds the owner's tab now comes to the front with that tab active

#### Scenario: Chrome does not confirm the focus
- **WHEN** a second page opens and Chrome refuses to focus the owner's tab, or the worker does not answer
- **THEN** the second page tells the user to use the existing tab, does not say that it was focused, and starts no bridge

### Requirement: The answer of the bridge decides at the time limit
The page MUST wait at least 5 seconds longer for a connect or a send than the 30 seconds in which the bridge must answer. An
answer of the bridge that arrives in this time MUST be used as a normal answer. After its own time limit the page MUST
accept one late error for the request without an effect, and MUST treat a late success as a protocol violation. A late error MUST pass the same checks as every message of
the bridge: both versions, the known fields, and, when the error names a handle, that it is the one of the request. One that fails a check, or a second one for the same request, is a protocol
violation. A message of an earlier port MUST be ignored.

#### Scenario: Success just after 30 seconds
- **WHEN** the bridge reports a connected phone 30.5 seconds after the page asked
- **THEN** the page uses the link, and the other phones stay connected

#### Scenario: Error just after 30 seconds
- **WHEN** the bridge reports a timeout 30.5 seconds after the page asked
- **THEN** the page shows this error for the phone, and the other phones stay connected

#### Scenario: The bridge does not answer
- **WHEN** no answer arrived 35 seconds after the page asked
- **THEN** the request ends with a timeout

#### Scenario: Late error with a wrong version
- **WHEN** an error for a request that timed out arrives with an unknown envelope or API version or with the handle of another phone
- **THEN** the page ends the connection to the bridge as for every malformed message

#### Scenario: Late error from an old port
- **WHEN** the bridge was started again and an error of the earlier port arrives
- **THEN** it changes nothing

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
