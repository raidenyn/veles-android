## ADDED Requirements

### Requirement: Device rule points to the owner-input page
The body of the hook-delivered device rule SHALL point to `docs/device-runs.md` for what a run with real devices needs from
the owner, so that planning reads it before it asks. The body MUST still name no tool and no command.

#### Scenario: Planning meets the owner-input page
- **WHEN** a planning skill delivers the rule
- **THEN** the delivered text names `docs/device-runs.md`

### Requirement: Extent of a real-device run
A run on real devices for one change SHALL cover the affected cases only, on each platform whose code changed; for code that
the platforms share, one computer is enough. The full set of device cases SHALL run before a
release, or when a new version of an operating system or of Chrome must be checked, and the release procedure SHALL name it.

#### Scenario: One task
- **WHEN** a change touches how links end on Windows
- **THEN** only the cases about ending links run, on Windows

#### Scenario: Release
- **WHEN** a release is prepared
- **THEN** the full set of device cases runs, or the release record says what did not run and why

## MODIFIED Requirements

### Requirement: Real-environment testing rule
The repository SHALL provide a hook-delivered rule `.agents/hooked-rules/repo-real-device-testing.md` that requires automated
tests for every behaviour change, and a planned and executed run on real devices only for a change that touches the contract
with them. The contract is: Bluetooth on the phone and in the native host's platform backends; Android system behaviour
(notification access, lock state, permissions, companion association, background service); how Chrome starts the native host,
installers included; and the message format between phone, host and extension, pairing and session setup included. A change
that touches the behaviour of a device case which has no full automated test MUST also run that case.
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

### Requirement: End-to-end coverage across components
A change that affects more than one component MUST also be covered by an end-to-end scenario across those components. The
scenario SHALL be automated, and it SHALL run on real devices when the change touches the contract with them.

#### Scenario: Multi-component change
- **WHEN** a change affects more than one component, such as Android and the web-extension, but not the contract with devices
- **THEN** an automated scenario covers them together

#### Scenario: Multi-component change of the message format
- **WHEN** a change alters the message format between phone and extension
- **THEN** the end-to-end scenario also runs on real devices
