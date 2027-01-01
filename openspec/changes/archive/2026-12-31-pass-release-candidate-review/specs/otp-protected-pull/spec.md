## MODIFIED Requirements

### Requirement: No OTP content outside the session and the page
Code, merchant and amount of a pulled event MUST NOT appear in a log, a diagnostic entry, a file, local or sync
browser storage, a runtime message or an error text on either side. The only allowed place outside the connector
page is Chrome's browser-session storage, which is in memory, closed to content scripts and bound by the rules of
`otp-chrome-history`. A code that is copied, by the user or by
`otp-automatic-copy`, is written to the clipboard and nowhere else. For an automatic copy the code alone MAY pass
through the extension's own runtime messages to the service worker and the clipboard page, which MUST NOT keep it.

#### Scenario: Log and storage scan
- **WHEN** an event was pulled, and the phone's log, the app's files, the connector's diagnostics and the extension's local and sync storage are searched for its code and merchant
- **THEN** none of them contains either value

#### Scenario: Content script reads session storage
- **WHEN** a content script that a test adds to the extension reads browser-session storage while an event is stored
- **THEN** Chrome denies the access

#### Scenario: Automatic copy
- **WHEN** a code was copied automatically and the extension's local and sync storage, its diagnostics and its console are searched for it
- **THEN** none of them contains it, and no message inside the extension held the merchant or the amount

### Requirement: Gate B precedes the stable release
A production build of the extension MAY offer pairing and pull events while the Gate B evidence is not accepted
(owner decision, 2026-12-24). Such a build MAY be published as an early version when the release says so, as
`release-publishing` requires (owner decision, 2026-12-29). The stable release MUST wait for the accepted Gate B evidence. The development pairing panel MUST stay out of every production build, and an automated check MUST fail
when it does not. Release builds of the Android app MAY pair, answer pulls and push events before acceptance (owner
decisions, 2026-12-24).

#### Scenario: Pairing panel in a production bundle
- **WHEN** the production extension bundle contains the development pairing panel
- **THEN** the bundle check fails

#### Scenario: Pairing in a production bundle
- **WHEN** the production extension bundle is opened while Gate B is open
- **THEN** the connector page offers "Pair a phone"

#### Scenario: Early version while Gate B is open
- **WHEN** a release with the extension is prepared while Gate B is not accepted
- **THEN** it can be published, and its notes say that it is an early version and not the stable release

## RENAMED Requirements

- FROM: `### Requirement: Gate B precedes publishing the extension`
- TO: `### Requirement: Gate B precedes the stable release`
