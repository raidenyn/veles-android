# real-device-testing Specification

## Purpose
This capability defines the hook-delivered rule that requires automated tests for every behaviour change and a run on real devices for a change that touches the contract with them, and honest reporting when an environment is unavailable.

## Requirements

### Requirement: Real-environment testing rule
The repository SHALL provide a hook-delivered rule `.agents/hooked-rules/repo-real-device-testing.md` that requires automated
tests for every behaviour change, and a planned and executed run on real devices only for a change that touches the contract
with them. The contract is: Bluetooth on the phone and in the native host's platform backends; Android system behaviour
(notification access, lock state, permissions, companion association, background service); how Chrome starts the native host,
installers included; and the message format between phone, host and extension, pairing and session setup included. A change
that touches the behaviour of a device case which has no full automated test MUST also run that case, unless the case fails
because of a named fault or needs phones without a pairing; the report MUST then name it.
A case that `docs/device-runs.md` does not list as automated MUST count as not automated.

A change whose effect on the contract is unclear MUST count as touching it. The rule's body MUST NOT name tools or
commands and MUST say what to do when a device, an emulator or a browser is unavailable; its frontmatter and pointer may name the gated command.

The rule MUST be delivered at the planning moments (the fast-forward, propose and continue skills, and
`openspec instructions tasks|plan`), at the apply and verify skills, at `openspec instructions finalize`, and by a
gate on `gh pr create`, so that work outside the openspec workflow meets it before its pull request. Its always-on
pointer MUST state the rule itself: a behaviour change needs automated tests, and a change that touches the contract with
real devices, or behaviour that only a device case checks, also needs a run on them, stated in the PR or report.

#### Scenario: Android logic change
- **WHEN** a change alters Android code behaviour outside the contract, such as a template or a settings screen
- **THEN** its automated tests are enough and no real-device run is planned

#### Scenario: Web-extension logic change
- **WHEN** a change alters web-extension behaviour outside the contract, such as the text of its page
- **THEN** its automated tests are enough and no real-device run is planned

#### Scenario: Shared logic change
- **WHEN** a change alters the message format or a platform backend of the native host
- **THEN** the plan includes the affected device cases on each platform whose code changed, or on one computer when only shared code changed, and they are executed before the work is called done

#### Scenario: Case without an automated test
- **WHEN** a change alters behaviour that only a device case checks
- **THEN** that case runs on a real device

#### Scenario: Surprise on a device
- **WHEN** a device behaves in a way that no automated test expected
- **THEN** the same change adds it to the automated tests

#### Scenario: Work outside the workflow
- **WHEN** an agent that never ran an openspec skill or command runs `gh pr create`
- **THEN** the call is denied once with the rule text, and the re-run proceeds

#### Scenario: Pointer keeps the rule
- **WHEN** the hooks are disabled
- **THEN** the root `AGENTS.md` pointer still states when a change needs a run on real devices

#### Scenario: Case that cannot run for one change
- **WHEN** a change touches the behaviour of a case that fails because of a named fault
- **THEN** the case is not run, and the report names it and its fault

### Requirement: End-to-end coverage across components
A change that affects more than one component MUST also be covered by an end-to-end scenario across those components. The
scenario SHALL be automated, and it SHALL run on real devices when the change touches the contract with them.

#### Scenario: Multi-component change
- **WHEN** a change affects more than one component, such as Android and the web-extension, but not the contract with devices
- **THEN** an automated scenario covers them together

#### Scenario: Multi-component change of the message format
- **WHEN** a change alters the message format between phone and extension
- **THEN** the end-to-end scenario also runs on real devices

### Requirement: Exemption and honest reporting
Changes limited to documentation, comments, formatting or other edits with no behaviour change SHALL be exempt. The rule MUST require the result to state what ran and on what, and when a required device or browser is unavailable the agent MUST report that and ask, and MUST NOT report the change as tested.

#### Scenario: Documentation-only change
- **WHEN** a change only edits documentation, comments or formatting
- **THEN** no real-environment run is required

#### Scenario: Environment unavailable
- **WHEN** a required device or browser cannot be used
- **THEN** the agent reports it and asks how to obtain the environment or to proceed with explicitly incomplete testing, and does not state the change was tested

### Requirement: macOS Bluetooth test apps use one fixed identity and one grant
A real macOS Bluetooth E2E run SHALL use one fixed app identity: a bundle identifier and the repository's approved macOS signing identity, never an ad-hoc or linker-only signature. It SHALL compare the app's designated requirement with the recorded baseline before launch. A person MAY be asked to grant Bluetooth once per identity, including a planned first-use grant; the rule MUST forbid a TCC reset and an unplanned retry past an undetermined or denied authorization.

#### Scenario: Rebuild reuse
- **WHEN** the same bundle identifier and signing identity are rebuilt and launched again
- **THEN** the designated requirement equals the recorded baseline, the first scan starts without a permission prompt, and the validated TCC log window shows no `AUTHREQ_PROMPTING`, `CFUserNotification` or grant-write event

#### Scenario: Ad-hoc build or changed bundle identifier
- **WHEN** a Bluetooth test bundle is ad-hoc or linker-only signed, or its bundle identifier differs from the recorded identity
- **THEN** the rule rejects it as a new TCC identity instead of reporting the run as reusing the grant

#### Scenario: Replaced certificate with an unchanged requirement
- **WHEN** a replaced or renewed certificate still produces the recorded designated requirement
- **THEN** the run may reuse the existing grant; the designated requirement comparison, not the certificate's issuance, decides

#### Scenario: New identity
- **WHEN** the bundle identifier, certificate or team change makes the designated requirement differ from the baseline
- **THEN** the rule requires one person-approved grant and a recorded requirement comparison, and does not treat the old grant as reused

#### Scenario: Planned first grant
- **WHEN** a planned, attended first-use run has no grant and the person approves the Bluetooth prompt
- **THEN** the grant is recorded and later runs reuse it; no reset is performed

#### Scenario: No reset or unplanned retry
- **WHEN** a reuse run unexpectedly reaches `notDetermined`, `permission_pending` or `denied`
- **THEN** the rule forbids a TCC reset and a retry, and requires fixing the identity or launch path before the run is repeated

### Requirement: macOS Bluetooth test apps launch through a supported route and prove reuse
A real macOS Bluetooth E2E run SHALL launch the Bluetooth-capable process through LaunchServices from the logged-in GUI session, or through Chrome's Native Messaging host from inside the signed bundle, never as a bare executable from a terminal or SSH session. It SHALL verify reuse with a validated TCC log window; an unvalidated capture is inconclusive, not evidence.

#### Scenario: Launch attribution
- **WHEN** the host is executed from a terminal or SSH session instead of LaunchServices or Chrome
- **THEN** the rule treats the run as invalid; the measured SSH case attributes the request to the parent process, and other terminal contexts are forbidden by policy even though unmeasured

#### Scenario: Inconclusive log
- **WHEN** the TCC log capture is empty, unreadable, wrongly filtered or lacks the positive-control records
- **THEN** the run reports BLOCKED or inconclusive and does not claim the grant was reused

### Requirement: Device rule points to the owner-input page
The body of the hook-delivered device rule SHALL point to `docs/device-runs.md` for what a run with real devices needs from
the owner, so that planning reads it before it asks. The body MUST still name no tool and no command.

#### Scenario: Planning meets the owner-input page
- **WHEN** a planning skill delivers the rule
- **THEN** the delivered text names `docs/device-runs.md`

### Requirement: Extent of a real-device run
A run on real devices for one change SHALL cover the short smoke case and the affected cases that automated tests do not cover in
full, except a case with a named fault or one that needs phones without a pairing, on each platform whose code changed; for code that
the platforms share, one computer is enough. The full set of device cases SHALL run before a
release, or when a new version of an operating system or of Chrome must be checked, and the release procedure SHALL name it.

#### Scenario: One task
- **WHEN** a change touches how links end on Windows
- **THEN** only the smoke case and the cases about ending links run, on Windows

#### Scenario: Covered case
- **WHEN** a change touches the contract and all affected cases count as automated
- **THEN** the smoke case runs on real devices and the others do not

#### Scenario: Release
- **WHEN** a release is prepared
- **THEN** the full set of device cases runs, each on every platform that it supports, the cases with the real lifetime of a code included
