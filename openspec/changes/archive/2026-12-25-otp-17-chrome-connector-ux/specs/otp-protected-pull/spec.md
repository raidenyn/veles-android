## RENAMED Requirements

- FROM: `### Requirement: Production extension builds stay unpaired while Gate B is open`
- TO: `### Requirement: Gate B precedes publishing the extension`

## MODIFIED Requirements

### Requirement: No OTP content outside the session and the page
Code, merchant and amount of a pulled event MUST NOT appear in a log, a diagnostic entry, a file, local or sync
browser storage, a runtime message or an error text on either side. The only allowed place outside the connector
page is Chrome's browser-session storage, which is in memory, closed to content scripts and bound by the rules of
`otp-chrome-history`. The code that the user copies is written to the clipboard and nowhere else.

#### Scenario: Log and storage scan
- **WHEN** an event was pulled, and the phone's log, the app's files, the connector's diagnostics and the extension's local and sync storage are searched for its code and merchant
- **THEN** none of them contains either value

#### Scenario: Content script reads session storage
- **WHEN** a content script of the extension reads browser-session storage while an event is stored
- **THEN** Chrome denies the access

### Requirement: Gate B precedes publishing the extension
A production build of the extension MAY offer pairing and pull events while the Gate B evidence is not accepted
(owner decision, 2026-12-24). Such a build MUST NOT be published or given to users before the Gate B evidence is
accepted. The development pairing panel MUST stay out of every production build, and an automated check MUST fail
when it does not. Release builds of the Android app MAY pair, answer pulls and push events before acceptance (owner
decisions, 2026-12-24).

#### Scenario: Pairing panel in a production bundle
- **WHEN** the production extension bundle contains the development pairing panel
- **THEN** the bundle check fails

#### Scenario: Pairing in a production bundle
- **WHEN** the production extension bundle is opened while Gate B is open
- **THEN** the connector page offers "Pair a phone"
