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
- **WHEN** a content script of the extension reads browser-session storage while an event is stored
- **THEN** Chrome denies the access

#### Scenario: Automatic copy
- **WHEN** a code was copied automatically and the extension's local and sync storage, its diagnostics and its console are searched for it
- **THEN** none of them contains it, and no message inside the extension held the merchant or the amount
