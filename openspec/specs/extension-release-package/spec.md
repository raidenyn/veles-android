# extension-release-package Specification

## Purpose

What a release of the browser extension may hold and do, and how its store texts and its version of the bridge API stay true to it.

## Requirements

### Requirement: A release holds the production build
The extension ZIP of a release MUST be built for the production channel, and the finished ZIP MUST be compared with the folder that was checked. A missing ZIP or a
difference MUST stop the release. The Web Store id is not needed for this, and a test identity MUST NOT be shipped in its place. An unknown channel or two channel settings at once MUST fail the build.

#### Scenario: Release without a configuration
- **WHEN** the release workflow builds the extension without a Web Store id
- **THEN** the ZIP holds the production build

#### Scenario: ZIP differs from the checked folder
- **WHEN** one file of the ZIP differs from the checked folder, or the ZIP does not exist
- **THEN** the package step fails

#### Scenario: Workflow packages the development build
- **WHEN** the workflow that builds the released ZIP calls the development package command
- **THEN** a contract test fails

### Requirement: No test tools in a release
The production build MUST NOT contain debug panels, the debug access to trust data, the clipboard test, or the message that this test sends to the service worker.

#### Scenario: Clipboard test
- **WHEN** the production page is opened
- **THEN** it has no control for a clipboard test, and the service worker refuses the message of that test

#### Scenario: Check itself works
- **WHEN** the check for debug code runs on the development build
- **THEN** it finds the debug code there

### Requirement: Only the permissions that a feature uses
The packaged manifest MUST request exactly `storage`, `nativeMessaging`, `offscreen`, `clipboardWrite` and `alarms`, no optional permission and no access to a site. It MUST register no content script. Its content security policy
MUST allow only the extension's own scripts and its own WebAssembly.

#### Scenario: Added permission
- **WHEN** a change adds a permission, site access or a content script
- **THEN** the package check fails and names it

### Requirement: The extension loads nothing from a network
The packaged extension MUST NOT hold code that sends or loads data over a network, other than its own packaged files, and MUST NOT load code from outside the package. A link that the user opens is allowed.

#### Scenario: Network call in the bundle
- **WHEN** a packaged script calls a network API with an address that is not a packaged file
- **THEN** the package check fails and names the file

### Requirement: Store texts match the extension
The repository MUST hold the texts for the Chrome Web Store: purpose, a reason for each permission, the handled data with its place and time of storage, and the statement on remote code. A check MUST fail when the
permissions of the texts and of the packaged manifest differ. The texts MUST say that copied codes follow the clipboard rules of the operating system, and that a separately installed program does the
Bluetooth work.

#### Scenario: Permission without a reason
- **WHEN** the manifest has a permission that the texts do not explain, or the texts explain one that it does not have
- **THEN** the check fails and names it

### Requirement: Extension and bridge of different versions
An extension and a native host MUST work together when they support a common API version. Without one, the host MUST refuse, no phone may be connected, and the page MUST say that the
versions do not fit and that the bridge or the extension needs an update. The host's answer does not say which one is older, so the page MUST NOT name one.

#### Scenario: Common version
- **WHEN** a host that also supports a newer API is used with this extension
- **THEN** they use the common version and work

#### Scenario: No common version
- **WHEN** the packaged extension is opened in Chrome with a host that supports only another API version
- **THEN** the page asks the user to update the bridge or the extension, and connects to no phone
