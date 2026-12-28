## ADDED Requirements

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
