## ADDED Requirements

### Requirement: Text typed for a test is never stored
The text that a user types or pastes on the Test screen MUST stay in memory and MUST NOT reach storage of the app. After an update from a
version that stored it, the app MUST delete the stored text at its first start.

#### Scenario: Pasted bank message
- **WHEN** a bank message is pasted on the Test screen and the process of the app ends
- **THEN** no file of the app holds the text, and the screen opens without it

#### Scenario: Update from a version that stored it
- **WHEN** the app starts after an update and the old store holds a typed text
- **THEN** the stored text is deleted

## MODIFIED Requirements

### Requirement: Backups hold no OTP text or sharing state
Cloud backup and device transfer of the Android app MUST exclude the typed test text that an
earlier version stored, the raw-log setting, the sharing switch, the trust data and the record of pairing attempts. Bank patterns and app settings MUST stay included. A check MUST fail for a new place of
stored data until it is listed as excluded or approved.

#### Scenario: Backup content
- **WHEN** an earlier version stored test text, sharing was used, a phone was paired, and the app is backed up
- **THEN** the backup holds the bank patterns and app settings, and none of the excluded data

#### Scenario: New store without a decision
- **WHEN** a change opens a preferences file that neither list names
- **THEN** the check fails and names it
