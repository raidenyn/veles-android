# otp-chrome-history Specification

## Purpose

Which received events Chrome keeps, for how long, and what clears them.

## Requirements

### Requirement: Bounded merged history
Chrome MUST keep at most five received events for all phones together, in the memory of the connector page only.
It MUST identify an event by its phone installation id and event id, and MUST show a repeated event once. When
more than five events are live, Chrome MUST drop the ones that expire first.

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
- **WHEN** the connector page is reloaded
- **THEN** the history is empty until a phone answers a pull or sends a push

### Requirement: Lifetime is never extended
Chrome MUST count a pulled event's remaining lifetime from the moment it sent the pull request, and a pushed event's
from the moment the push arrived. It MUST treat the event as expired as soon as either the monotonic clock or the system clock reaches that lifetime. A repeated event
MUST NOT get a later expiry. An event received with a remaining lifetime of 0 MUST NOT be stored or shown.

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
the page becomes visible.

#### Scenario: Expiry while the page is open
- **WHEN** the lifetime of the only event ends
- **THEN** the page shows that there are no recent codes

#### Scenario: Return to a background tab
- **WHEN** an event expired while the page was hidden and its timer was delayed
- **THEN** the event is removed when the page becomes visible

### Requirement: Events that Chrome may no longer keep are cleared
Revoking a phone or a mutual removal MUST clear that phone's events only. An identity reset, a trust-store
failure and a closed native port MUST clear all events. An answer that was requested before the clearing, or a
push on a session that was open before it, MUST NOT restore cleared events. A disconnect or a blocked pull MUST NOT clear events that are still live.

#### Scenario: One phone is revoked
- **WHEN** the history holds events of two phones and one of them is revoked
- **THEN** only the other phone's events remain

#### Scenario: Answer in progress during revocation
- **WHEN** a phone is revoked while its answer is being processed
- **THEN** no event of that phone is in the history afterwards

#### Scenario: Native port closes
- **WHEN** the native host exits while events are stored
- **THEN** the history is empty

#### Scenario: Phone disconnects
- **WHEN** a phone disconnects while its event has 100 seconds left
- **THEN** the event stays until it expires

#### Scenario: Push in progress during revocation
- **WHEN** a phone is revoked while its push is being processed
- **THEN** no event of that phone is in the history afterwards
