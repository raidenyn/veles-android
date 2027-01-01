# local-otp-notification Specification

## Purpose

The local one-time code notification works without settings, clipboard or connected computers, and never costs the user the bank’s notification.

## Requirements

### Requirement: The local notification does not depend on settings or clipboard
The phone MUST post its notification for a matched OTP also when reading the settings or copying to the clipboard fails. A
failed copy MUST be treated as not copied.

#### Scenario: Clipboard fails
- **WHEN** automatic copy is on and the clipboard refuses the write
- **THEN** the notification with the code is posted and does not say that the code was copied

#### Scenario: Settings cannot be read
- **WHEN** the settings store fails while a matched OTP is handled
- **THEN** the notification with the code is posted and nothing is copied

### Requirement: The bank's notification stays when Veles cannot show its own
The phone MUST remove the bank's notification only when the message was matched and handled, notifications of the app are
allowed, and the OTP channel is not blocked. In every other case it MUST leave it.

#### Scenario: Normal case
- **WHEN** a bank message is matched and Veles can post notifications
- **THEN** the Veles notification is posted and the bank's one is removed

#### Scenario: Notifications of the app are blocked
- **WHEN** a bank message is matched while notifications of Veles are not allowed
- **THEN** the bank's notification stays

#### Scenario: OTP channel is blocked
- **WHEN** a bank message is matched while the OTP channel is blocked
- **THEN** the bank's notification stays

### Requirement: The notification is at least as private as the bank's one
The Veles notification for a matched message, and the one that replaces it after a copy, MUST have the stricter lock screen visibility of
the bank's notification and of Veles' own default. Secret is stricter than private, and private is stricter than public.

#### Scenario: Bank hides its message
- **WHEN** a bank message with secret visibility is matched
- **THEN** the Veles notification has secret visibility

#### Scenario: After a copy
- **WHEN** the user copies the code from that notification and Veles posts it again
- **THEN** it still has secret visibility

#### Scenario: Bank message is public
- **WHEN** a bank message with public visibility is matched
- **THEN** the Veles notification keeps the default visibility
