## MODIFIED Requirements

### Requirement: Code readout never logged
The code MUST be exposed only as on-screen text, on the debug screen and on the Connections screen, and in debug
builds also as an in-process `StateFlow` for instrumentation. A logcat line, broadcast, notification, Chrome
`DiagnosticRing` entry or view-model snapshot MUST NOT contain it. Scripted broadcasts MUST NOT echo it.

#### Scenario: Logger guard
- **WHEN** the guard test scans the source
- **THEN** it fails if `PairingCode` is passed to a logger

#### Scenario: Broadcast start
- **WHEN** a debug broadcast starts a window
- **THEN** nothing in its result or logs includes the code

### Requirement: Release exclusion guards
`releaseHookGuard` MUST scan the R8 output for the debug pairing surface, including the peer management controls and
their strings, through its `releaseHookForbidden` list, and `bundle.test.ts` MUST check the production bundle for the
same strings. The pairing engines and the revocation coordinator MAY link into release builds, but release builds
MUST NOT expose the debug controls.

#### Scenario: Release pairing_request
- **WHEN** a release build receives `pairing_request` and the user has not opened a window
- **THEN** it sends the generic rejection

#### Scenario: Peer controls absent from release
- **WHEN** the release APK and the production bundle are scanned
- **THEN** none of the peer-management debug strings appear

## ADDED Requirements

### Requirement: Release pairing window
An Android release build MUST open a pairing window only through the user's Pair device action on the Connections
screen, under the same limits as a debug build.

#### Scenario: Release window
- **WHEN** the user taps Pair device on the Connections screen of a release build
- **THEN** a window opens with the lifetime and budgets of `pairing-window-admission`

#### Scenario: No other way
- **WHEN** a release build receives a debug pairing broadcast, or the service starts
- **THEN** no window opens
