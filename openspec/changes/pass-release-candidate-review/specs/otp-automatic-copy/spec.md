## ADDED Requirements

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

## MODIFIED Requirements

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
