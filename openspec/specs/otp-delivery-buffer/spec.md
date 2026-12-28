# otp-delivery-buffer Specification

## Purpose

Which matched OTPs become desktop events, their identity, limits, expiry and lifecycle, and their isolation from local behaviour, logs and storage.

## Requirements

### Requirement: Matched OTPs become desktop events
While Desktop Sharing is enabled, the phone MUST offer every matched OTP message to the desktop delivery
coordinator and MUST give each new event a random 16-byte event id that does not change while the event is
retained. While sharing is disabled, no event MUST be created. A message equal to one that is still retained
MUST NOT create a second event or change the retained event's id, receipt time or expiry.

#### Scenario: Stable id
- **WHEN** an OTP is matched while sharing is enabled and its events are requested twice before expiry
- **THEN** both answers contain the event with the same id and receipt time

#### Scenario: Sharing disabled
- **WHEN** an OTP is matched while sharing is disabled, and sharing is enabled afterwards
- **THEN** the buffer is empty

#### Scenario: Repeated identical message
- **WHEN** the same message is matched again two minutes after the first
- **THEN** one event is retained, with its first id and eight minutes of remaining lifetime

#### Scenario: Same message after expiry
- **WHEN** the same message is matched again after the first event expired
- **THEN** a new event with a new id and a full lifetime is retained

### Requirement: Only representable events are retained
An event MUST be retained only when every field fits the frozen OTP event bounds: code 1..16 and merchant
0..64 bytes of valid UTF-8 without U+0000..U+001F or U+007F, currency exactly three letters A-Z, amount not
negative with scale 0..8 and a magnitude in unsigned 64 bits. Any other message MUST be left out as a
whole, without shortening or rounding a field, and MUST NOT evict a retained event.

#### Scenario: Merchant too long
- **WHEN** a matched message has a merchant of 65 UTF-8 bytes
- **THEN** no event is retained, and the local notification is still posted

#### Scenario: Extreme amount
- **WHEN** a matched message has the amount `1e999999999`
- **THEN** it is left out without expanding the number

### Requirement: Five-event limit
The buffer MUST NOT hold more than five events in total. A sixth event MUST evict the oldest one.

#### Scenario: Sixth event
- **WHEN** six different OTPs are matched within ten minutes
- **THEN** the five newest are retained, ordered from oldest to newest

### Requirement: Ten-minute expiry
The phone MUST decide expiry on a monotonic clock that includes sleep. An event MUST expire at most 600
seconds after receipt, and an event with less than one whole second left MUST count as expired. The remaining
lifetime MUST be the floor in whole seconds, from 1 to 600. An expired event MUST NOT be returned.

#### Scenario: Expiry boundary
- **WHEN** events are requested 599.0 seconds and then 599.001 seconds after receipt
- **THEN** the first answer has a remaining lifetime of 1 and the second does not contain the event

#### Scenario: Wall clock changed
- **WHEN** the wall clock is moved while an event is retained
- **THEN** its remaining lifetime does not change

#### Scenario: Expiry during sleep
- **WHEN** the phone sleeps past an event's expiry and the events are requested at once after the wake
- **THEN** the event is not returned

### Requirement: Removal without a request
The phone MUST remove expired events from memory without any request, within 30 seconds of awake time after
their expiry.

#### Scenario: Nothing asks for events
- **WHEN** nothing requests events for ten minutes after the last receipt while the phone is awake
- **THEN** the buffer is empty

#### Scenario: Wake after a long sleep
- **WHEN** the phone sleeps past the expiry of every event and then stays awake for 30 seconds
- **THEN** the buffer is empty without a request

### Requirement: Buffer lifecycle
The buffer MUST exist only in process memory. Disabling Desktop Sharing MUST clear it before the disable
call returns, also when sharing is enabled again immediately. Process death and reboot MUST leave no event
behind. Loss of Bluetooth, of a permission or of the sharing service while sharing stays enabled MUST NOT
clear it, and starting sharing again while it is enabled MUST NOT clear it.

#### Scenario: Disable and enable
- **WHEN** sharing is disabled and immediately enabled while events are retained
- **THEN** the buffer is empty

#### Scenario: Process death
- **WHEN** the app process is killed while events are retained and starts again with sharing still enabled
- **THEN** the buffer is empty and newly matched OTPs are retained

#### Scenario: Bluetooth off
- **WHEN** Bluetooth is turned off while sharing is enabled and events are retained
- **THEN** the unexpired events are still retained

### Requirement: Local behaviour is independent
The existing local handling of a matched OTP MUST start before the desktop coordinator is called. A failure
of the coordinator MUST NOT change the local notification, auto-copy, the handling result or the
cancellation of the source notification.

#### Scenario: Coordinator fails
- **WHEN** the coordinator throws while handling a matched OTP
- **THEN** the local handler has already received the message, and the message is reported as accepted

### Requirement: No OTP in logs or storage
The delivery domain MUST NOT write an OTP code, merchant or amount to logs, databases, preferences, files,
backups or saved UI state, and the text form of its event types MUST NOT contain them. Diagnostics MUST be
limited to outcomes, counts, reasons, policy and phone state, event ids and remaining lifetimes. The debug
commands MUST NOT exist in a release build.

#### Scenario: Log and storage scan
- **WHEN** an OTP was matched, retained and requested on a phone with default log settings
- **THEN** neither the app's log output nor any file in its data directory contains the code or the merchant

#### Scenario: Release build
- **WHEN** the minified release build is scanned
- **THEN** it contains no delivery debug command

### Requirement: Only a debug build can shorten the lifetime
A debug build MAY be told to give new events a lifetime shorter than 600 seconds, for device checks. The setting MUST accept only 5 to 600 seconds,
MUST be held in memory only, and MUST NOT change an event that is already retained. No build MUST retain an event for more than
600 seconds. A release build MUST NOT contain the setting. A test MUST fail when the lifetime of a release build is anything but the constant, and a check of the release package MUST fail when it contains the command.

#### Scenario: Short lifetime
- **WHEN** the lifetime is set to 30 seconds in a debug build and an OTP is matched
- **THEN** the event has a remaining lifetime of 30 seconds and is not returned after it

#### Scenario: Mixed lifetimes
- **WHEN** an event with 600 seconds is retained and a later one gets 30 seconds
- **THEN** the later one expires first and the first keeps its own expiry

#### Scenario: Longer lifetime asked
- **WHEN** a debug build is told to use 601 seconds
- **THEN** it refuses and the lifetime stays as it was

#### Scenario: App process ends
- **WHEN** the process of the debug app ends and starts again
- **THEN** new events have a lifetime of 600 seconds

#### Scenario: Release build
- **WHEN** the minified release build is scanned
- **THEN** it contains neither the setting nor its command, and new events have a lifetime of 600 seconds
