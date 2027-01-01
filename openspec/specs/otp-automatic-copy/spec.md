# otp-automatic-copy Specification

## Purpose

When Chrome copies a received code by itself, how the user controls it, and how a result is shown.

## Requirements

### Requirement: Automatic copy is off until the user turns it on
Chrome MUST copy no code by itself until the user turned automatic copy on with its button on the connector page. The
setting MUST apply to all phones, MUST survive a reload and a browser restart, and MUST be stored in local extension
storage without any event data. A setting that is missing, damaged or unreadable MUST count as off. When turning it on cannot be
saved, it MUST stay off, and the page MUST say so. Turning it on MUST NOT copy a code that is already on the page.

#### Scenario: First use
- **WHEN** the extension was never configured and a phone delivers a code
- **THEN** the clipboard does not change and the page says that automatic copy is off

#### Scenario: Browser restart
- **WHEN** the user turned automatic copy on and restarts Chrome
- **THEN** it is still on

#### Scenario: Damaged setting
- **WHEN** the stored setting does not have the expected form
- **THEN** automatic copy is off

#### Scenario: Turned on with codes on the page
- **WHEN** the page shows two codes and the user turns automatic copy on
- **THEN** the clipboard does not change until the next answered pull or new push

#### Scenario: Setting cannot be saved
- **WHEN** the user turns automatic copy on and the storage refuses the write
- **THEN** it stays off and the page says that the setting could not be saved

### Requirement: The page explains automatic copy
Next to the button the page MUST say that new codes from every phone are copied at once, also while the tab is in the
background, that each time a phone answers a request for its codes the newest one is copied again, that this replaces what is on the
clipboard, and that other apps can read the clipboard. The page MUST show whether automatic copy is on or off, and the
button MUST name what it does.

#### Scenario: Before turning it on
- **WHEN** automatic copy is off
- **THEN** the page shows the explanation, the state "off" and a button that turns it on

### Requirement: Every answered pull copies its newest code
While automatic copy is on, Chrome MUST copy the code of the newest live event of every `pull_events` answer that it merged, also
when the same events were received or copied before. The newest event is the one with the longest remaining lifetime;
when two are equal, the later one in the answer. A pull that is blocked, empty, failed, or answered after its events were cleared MUST copy
nothing. An event whose lifetime has ended MUST NOT be copied.

#### Scenario: Several codes
- **WHEN** a pull returns three events with 100, 400 and 250 seconds left
- **THEN** the clipboard holds the code of the event with 400 seconds left

#### Scenario: Repeated pull
- **WHEN** a pull copied a code, the user copied something else, and a second pull returns the same event
- **THEN** the clipboard holds that code again, and the page shows the event once

#### Scenario: First pull after a connect
- **WHEN** a phone connects by itself and its first pull returns one event
- **THEN** that code is copied

#### Scenario: Nothing to copy
- **WHEN** a pull returns no event, or the phone answers that its policy blocks delivery
- **THEN** the clipboard does not change

### Requirement: Every new push copies its code
While automatic copy is on, Chrome MUST copy the code of a pushed event that the page does not hold yet, once. A repeated push, a push
of an event that a pull already brought, and an event with a remaining lifetime of 0 MUST NOT be copied. The copy MUST
NOT delay or prevent the acknowledgement of the event.

#### Scenario: New code
- **WHEN** a phone pushes a new code
- **THEN** the clipboard holds exactly that code, letters and leading zeros included

#### Scenario: Repeated push
- **WHEN** a phone repeats a push because it missed the acknowledgement
- **THEN** that repeated push copies nothing

#### Scenario: Two phones
- **WHEN** two phones push one code each, one after the other
- **THEN** both are copied in that order, and the clipboard holds the second one

#### Scenario: Clipboard is slow
- **WHEN** the copy of a pushed code has not finished
- **THEN** the event is acknowledged without waiting for it

### Requirement: Copying works in the background and stops with the setting
An automatic copy MUST work while the connector tab is in the background. It MUST go through the service worker to a
clipboard page that exists only for that request. The clipboard page MUST receive only the code and the id of the
request, and MUST be closed afterwards. The service worker MUST read the setting directly before the copy and MUST
refuse when it is off. When the user turns automatic copy off, the page MUST send no further request from that moment,
and a request that was not yet admitted for copying when the change was stored MUST copy nothing. A request from a connector page that was closed, frozen, discarded or replaced MUST be refused.

#### Scenario: Background tab
- **WHEN** another tab has been in front for more than seven minutes and a phone pushes a code
- **THEN** the clipboard holds that code, and no clipboard page is left

#### Scenario: Turned off while a copy waits
- **WHEN** a copy waits in the service worker and the user turns automatic copy off
- **THEN** that code is not copied

#### Scenario: Turned off
- **WHEN** automatic copy was turned off and a phone answers a pull and pushes a code
- **THEN** the clipboard does not change

#### Scenario: Turning off cannot be saved
- **WHEN** the user turns automatic copy off and the storage refuses the write
- **THEN** this page copies no further code by itself, and it says that the setting could not be saved

#### Scenario: Page is gone
- **WHEN** the connector page is closed while its request waits
- **THEN** that code is not copied

### Requirement: The result is visible and holds no code
The page MUST say whether the last automatic copy worked and from which phone. A failure includes a refused clipboard and a request
without an answer for 10 seconds. The result MUST stay until the next automatic copy ends or automatic copy is turned
off; a failure MUST also go when the user copies a code by hand. While a failure is shown, the title of the tab MUST say so. A result MUST be announced once, without replacing the
announcement of the new code. A copy that was dropped because its code was no longer live is no result: it MUST show and
announce nothing. No result, title or announcement may contain the code; they MUST name only the phone.

#### Scenario: Copy works
- **WHEN** an automatic copy succeeds
- **THEN** the page says that the last code from that phone was copied

#### Scenario: Copy fails in the background
- **WHEN** the clipboard refuses a copy while another tab is in front, and the user returns a minute later
- **THEN** the title of the tab showed the failure, and the page still says that the code from that phone was not copied

#### Scenario: Next copy works
- **WHEN** an automatic copy fails and the next one succeeds
- **THEN** the page shows the success, and the title is the normal one

#### Scenario: Older result arrives late
- **WHEN** two copies are requested and the result of the first arrives after the second was requested
- **THEN** only the result of the second is shown

### Requirement: A failed copy changes nothing else
A failed automatic copy MUST NOT end or restart a session, a connection or the native port, MUST NOT change the history, the
badge or the acknowledgement, and MUST NOT be repeated by itself.

#### Scenario: Clipboard refuses
- **WHEN** an automatic copy fails while two phones are connected
- **THEN** both stay connected, the code stays on the page, and its Copy button works

#### Scenario: Codes after a failure
- **WHEN** an automatic copy failed and the phone pushes another code
- **THEN** that code is shown, acknowledged and copied as usual

### Requirement: A waiting copy ends with its code
An automatic copy that waits MUST NOT write to the clipboard after its event expired, or after the event left the page for
another reason, such as the removal of its phone, a reset, or newer events that pushed it out. For the second case the
service worker's last approval, directly before the write, is the boundary: the page tells the worker about an event that
left, and a message that the worker takes after that approval does not stop that write. The end time still holds. The
clipboard page MUST get only the code, the id of the request and, with the approval, the end time and the time that is left,
and MUST check both directly before the write, the second on its own monotonic clock. A code that was already written stays in the clipboard.
One known limit (owner, 2026-12-30): the request holds the time that is left when the page reads it, so a wall clock that is
set back between that reading and the worker's receipt extends the time by at most that interval.

#### Scenario: Code expires while the copy waits
- **WHEN** a copy waits for the clipboard page and the lifetime of its event ends, with no wall clock set back in the interval
  of the known limit above
- **THEN** the clipboard does not change, and no failure is shown

#### Scenario: Phone is removed while the copy waits
- **WHEN** a copy waits and the user removes the phone that sent the code and the service worker hears of it before it approves the write
- **THEN** the clipboard does not change

#### Scenario: Another code waits too
- **WHEN** copies of two phones wait and one of the phones is removed and the service worker hears of it before it approves a write
- **THEN** only the code of the other phone is copied

#### Scenario: Request without a deadline
- **WHEN** the service worker gets an automatic copy request without a valid id or end time
- **THEN** it refuses the request
