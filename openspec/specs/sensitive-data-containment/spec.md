# sensitive-data-containment Specification

## Purpose

OTP text, codes and secrets stay out of backups, logs, freed memory and captured evidence.

## Requirements

### Requirement: Backups hold no OTP text or sharing state
Cloud backup and device transfer of the Android app MUST exclude the typed test text, the raw-log setting, the sharing
switch and the trust data. Bank patterns and app settings MUST stay included. A check MUST fail for a new place of
stored data until it is listed as excluded or approved.

#### Scenario: Backup content
- **WHEN** test text was typed, sharing was used, and the app is backed up
- **THEN** the backup holds the bank patterns and app settings, and none of the excluded data

#### Scenario: New store without a decision
- **WHEN** a change opens a preferences file that neither list names
- **THEN** the check fails and names it

### Requirement: Direct log calls are refused
Checks MUST refuse a log call of the Android app that does not go through its log wrapper, and any console call in the
extension's product code. Configuration reload errors MUST be logged without the exception's message and without
names of the user's configurations.

#### Scenario: A direct log call is added
- **WHEN** a change adds a call of a platform logger, `println` or a stack trace print to the app, or a console call to the extension
- **THEN** the check of that component fails and names the place

#### Scenario: Protected traffic is silent
- **WHEN** a pairing, a pull and a push run through the extension
- **THEN** no console method was called

### Requirement: The crypto core leaves no secret copy in freed memory
The crypto core MUST NOT move the buffer that holds the shared secret while it is filled, and MUST wipe its own copies of
secret input and that buffer before it releases them.

#### Scenario: Transcript with the shared secret
- **WHEN** a pairing exchange is computed
- **THEN** the buffer has the capacity it was created with, and it is wiped before release

### Requirement: Captures are searched for the codes of the run
A leak scan MUST search the captures of a physical run for the codes, merchants and pairing codes that the run used, as
UTF-8, UTF-16, hexadecimal and Base64 text. It MUST name the file and the kind of a hit without printing the value,
and MUST fail when a given capture is missing or empty.

#### Scenario: A code is in a capture
- **WHEN** a capture contains a code of the run in one of these forms
- **THEN** the scan fails and names the file and the form, and its output does not contain the code

#### Scenario: A capture is missing
- **WHEN** a listed capture does not exist or is empty
- **THEN** the scan fails
