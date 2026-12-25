# otp-chrome-history Specification

## Purpose

Which received events Chrome keeps, for how long, and what clears them.

## Requirements

### Requirement: Bounded merged history
Chrome MUST keep at most five received events for all phones together, in the memory of the connector page and in
Chrome's browser-session storage only. It MUST identify an event by its phone installation id and event id, and MUST
show a repeated event once. When more than five events are live, Chrome MUST drop the ones that expire first. When
the page opens, it MUST show the stored events that are still live before any phone or the Native Bridge answers. It
MUST show a stored event only when its phone is in the trust store in state `active` or
`active_activation_pending`. Stored data that breaks the format or a field bound MUST be discarded as a whole.

#### Scenario: Repeated pull
- **WHEN** two pulls return the same event
- **THEN** the history holds it once

#### Scenario: Same event id from two phones
- **WHEN** two phones each send an event with the same event id
- **THEN** the history holds both events

#### Scenario: Limit across phones
- **WHEN** four live events of one phone are stored and another phone returns three that expire later
- **THEN** the history holds five events, and the two dropped ones are those that expire first

#### Scenario: Page reload
- **WHEN** the connector page is reloaded, or closed and opened again, while an event has 100 seconds left
- **THEN** the event shows at once, also when the Native Bridge is missing, and expires when those 100 seconds have passed

#### Scenario: Browser restart
- **WHEN** Chrome is closed and started again
- **THEN** the history is empty until a phone answers a pull or sends a push

#### Scenario: Stored event of an unknown phone
- **WHEN** the storage holds an event whose phone is not in the trust store
- **THEN** the event is not shown and leaves the storage

#### Scenario: Damaged stored data
- **WHEN** one of three stored events has a remaining lifetime of more than 600 seconds
- **THEN** no stored event is shown and the storage is emptied

### Requirement: Lifetime is never extended
Chrome MUST count a pulled event's remaining lifetime from the moment it sent the pull request, and a pushed
event's from the moment the push arrived. It MUST treat the event as expired as soon as either the monotonic clock or the system clock reaches that lifetime. A repeated event
MUST NOT get a later expiry. An event received with a remaining lifetime of 0 MUST NOT be stored or shown. For a
stored event the page MUST start from the lifetime that is left by the system clock, and MUST discard all stored
events when the system clock reads more than 2 seconds less than the highest value stored with them. When the system
clock was set back while no page was open and this rule does not notice it, an event MAY show for at most the
lifetime that it had left when it was stored.

#### Scenario: Slow answer
- **WHEN** an event with a remaining lifetime of 60 arrives 4 seconds after the request
- **THEN** it leaves the history 56 seconds after it arrived

#### Scenario: Repeated event with a longer lifetime
- **WHEN** a stored event with 100 seconds left is received again with a remaining lifetime of 600
- **THEN** it still expires after 100 seconds

#### Scenario: Computer sleeps
- **WHEN** the monotonic clock stands still while the system clock advances by more than the lifetime
- **THEN** the event is expired at the next read

#### Scenario: System clock changed while awake
- **WHEN** the system clock is set back by 1 second and the monotonic clock reaches the lifetime
- **THEN** the event is expired

#### Scenario: System clock set back
- **WHEN** the system clock reads more than 2 seconds less than the highest value seen
- **THEN** the history is emptied, and a later pull can fill it again

#### Scenario: System clock set back during a pull
- **WHEN** the system clock is set back by an hour between a request and its answer, and the computer then sleeps longer than the lifetime
- **THEN** the event is expired at the next read

#### Scenario: System clock set back while the page is closed
- **WHEN** the page is opened and the system clock reads an hour less than the value stored with the events
- **THEN** no stored event is shown and the storage is emptied

#### Scenario: Stored event is pulled again
- **WHEN** a restored event with 100 seconds left is received again with a remaining lifetime of 600
- **THEN** it still expires after 100 seconds

#### Scenario: Already expired
- **WHEN** an answer holds an event with a remaining lifetime of 0
- **THEN** the event is not stored or shown

#### Scenario: Pushed event
- **WHEN** a push with a remaining lifetime of 60 arrives
- **THEN** the event leaves the history 60 seconds later

#### Scenario: Repeated push
- **WHEN** a pushed event with 50 seconds left is pushed again with a remaining lifetime of 55
- **THEN** it still expires after 50 seconds

### Requirement: Expired events disappear without a user action
Chrome MUST remove an expired event from memory and from the page without a new pull, and MUST check again when
the page becomes visible. It MUST remove an expired event from browser-session storage within 35 seconds after the
expiry, also when the page is hidden, frozen or closed.

#### Scenario: Expiry while the page is open
- **WHEN** the lifetime of the only event ends
- **THEN** the page shows that there are no recent codes

#### Scenario: Return to a background tab
- **WHEN** an event expired while the page was hidden and its timer was delayed
- **THEN** the event is removed when the page becomes visible

#### Scenario: Expiry while the page is closed
- **WHEN** the page was closed and the lifetime of a stored event ends
- **THEN** the storage does not hold the event 35 seconds later

### Requirement: Events that Chrome may no longer keep are cleared
Revoking a phone or a mutual removal MUST clear that phone's events only. An identity reset, a trust-store
failure and the end of a native port that had become ready MUST clear all events, in memory and in storage. An
answer that was requested before the clearing, a push on a session that was open before it, and stored events that
are being loaded during it, MUST NOT restore cleared events. A disconnect, a blocked pull, a Native Bridge that never became ready, and the closing, reloading,
freezing or discarding of the page MUST NOT clear events that are still live.

#### Scenario: One phone is revoked
- **WHEN** the history holds events of two phones and one of them is revoked
- **THEN** only the other phone's events remain, in memory and in storage

#### Scenario: Answer in progress during revocation
- **WHEN** a phone is revoked while its answer is being processed
- **THEN** no event of that phone is in the history afterwards

#### Scenario: Stored events load during a reset
- **WHEN** the identity is reset while stored events are being loaded
- **THEN** the history and the storage are empty afterwards

#### Scenario: Native port closes
- **WHEN** the native host exits while events are stored
- **THEN** the history and the storage are empty

#### Scenario: Native host is missing
- **WHEN** the page opens with live stored events and no native host is installed
- **THEN** the events stay until they expire

#### Scenario: Phone disconnects
- **WHEN** a phone disconnects while its event has 100 seconds left
- **THEN** the event stays until it expires

#### Scenario: Push in progress during revocation
- **WHEN** a phone is revoked while its push is being processed
- **THEN** no event of that phone is in the history afterwards

### Requirement: Code cards
The page MUST show one card per live event, the one that expires last first, with the phone's name, the code, the
merchant, the amount with its currency, the age and the time left. The age MUST be 600 seconds minus the remaining
lifetime, not the time that the phone reports. A merchant or currency that the event does not have MUST be left out.
All values MUST be shown as text, never as markup.

#### Scenario: Codes of two phones
- **WHEN** two phones each delivered a code
- **THEN** each card names its own phone

#### Scenario: Phone clock is wrong
- **WHEN** the phone's clock is an hour ahead and an event has 420 seconds left
- **THEN** its card says that the code is 3 minutes old

#### Scenario: Time passes
- **WHEN** a minute passes without a new pull
- **THEN** the age and the time left on the cards change

### Requirement: Manual copy
Except for the automatic copy that `otp-automatic-copy` defines, Chrome MUST copy a code to the clipboard only after
the user chose Copy on its card, and MUST copy exactly the code of that card. It MUST NOT copy a code whose lifetime ended. It MUST show whether the copy worked, and the message
MUST NOT contain the code. A failed copy MUST NOT change the history or a connection.

#### Scenario: Copy works
- **WHEN** the user chooses Copy on one of two cards
- **THEN** the clipboard holds that card's code as it is, letters and leading zeros included, and the card says "Copied"

#### Scenario: Clipboard refuses
- **WHEN** Chrome refuses the clipboard write
- **THEN** the card says that the copy failed, the code stays visible and the phone stays connected

#### Scenario: Code expired before the click
- **WHEN** the lifetime ended and the user chooses Copy before the card disappeared
- **THEN** nothing is copied and the page says that the code expired

#### Scenario: Pull without a click
- **WHEN** automatic copy is off and a pull returns new codes
- **THEN** the clipboard does not change

### Requirement: Badge shows the number of live codes
The toolbar icon MUST show the number of live events on every tab while the connector page is alive, and nothing when
there are none. It MUST follow a new, removed or cleared event at once, and an expiry within 35 seconds, also while
the page is hidden. When the page that owns the badge is closed, frozen or discarded, the badge MUST be cleared at
once, and MUST stay empty until a connector page reports codes again. The end of any other tab MUST NOT change it.
The badge and the icon's title MUST NOT contain a code.

#### Scenario: Two live codes
- **WHEN** the page holds two live codes and another tab is in front
- **THEN** the badge shows 2

#### Scenario: Expiry in the background
- **WHEN** the page is hidden and one of two codes expires
- **THEN** the badge shows 1 within 35 seconds

#### Scenario: Page is closed
- **WHEN** the page is closed while two codes are live
- **THEN** the badge is empty at once, and stays empty when one of the codes expires

#### Scenario: Page is opened again
- **WHEN** the page is opened again while two stored codes are live
- **THEN** the badge shows 2

#### Scenario: Another tab is closed
- **WHEN** a tab that is not the connector page is closed
- **THEN** the badge does not change

#### Scenario: Late message of an ended page
- **WHEN** the page is frozen while its last change is still being counted
- **THEN** the badge stays empty
