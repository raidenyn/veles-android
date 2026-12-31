## ADDED Requirements

### Requirement: The draft takes only the checked installers
When the installer is RELEASE, the installer gate MUST hand over the SHA-256 of each signed installer that it checked, and only when it found
no error. Drafting MUST compare each installer file with that value before it copies, attests or uploads anything. Without the values of the gate
drafting MUST fail. When the installer is CARRY, there are no such values, and the rules for carried assets apply.

#### Scenario: Another file is downloaded
- **WHEN** the gate passed and the installer file given to the draft job has another SHA-256
- **THEN** the draft job fails before an attestation exists, and names the file

#### Scenario: Checked files
- **WHEN** both installer files have the SHA-256 values of the gate
- **THEN** the draft holds exactly these files

### Requirement: Open gates are shown before the approval
Before the owner is asked to approve a publication, the run summary and the draft's release notes MUST show the decisions of Gate B and Gate D.
While one of them is not accepted, they MUST say that this is an early version and not the stable release, and MUST list each case that was not
run or failed. An open gate MUST NOT block the publication (owner decision, 2026-12-29). A gate record that cannot be read MUST
stop the run.

#### Scenario: Gates are open
- **WHEN** the owner publishes while Gate D is open and three of its cases were not run
- **THEN** the summary and the release notes say that this is an early version and name the three cases, and the owner can approve

#### Scenario: Both gates accepted
- **WHEN** both decisions are accepted
- **THEN** the notes say so in one line, without the early version text

#### Scenario: Record is damaged
- **WHEN** the Gate D matrix is not valid JSON
- **THEN** the run fails before a draft exists

## MODIFIED Requirements

### Requirement: Readiness covers partial releases
Drafting SHALL proceed only when the guard, plan, supply-chain policy and carry jobs succeeded and, for every component, each of its jobs, for the installer also both rebuild jobs, succeeded if the component is RELEASE or was skipped if it is CARRY. Any failed or cancelled job MUST block drafting.

#### Scenario: Extension-only release
- **WHEN** the web extension is RELEASE and its build succeeded while Android and installer jobs were skipped as CARRY
- **THEN** drafting proceeds

#### Scenario: Selected job skipped
- **WHEN** Android is RELEASE but `sign-android` was skipped
- **THEN** drafting is blocked

#### Scenario: Second installer build missing
- **WHEN** the installer is RELEASE and one of its rebuild jobs failed, was cancelled or was skipped
- **THEN** drafting is blocked

### Requirement: Installer release gate
When the installer is RELEASE, the publish workflow SHALL build, verify and sign both the Windows and macOS installers and run the installer release gate (`release_gate.py bundle` and `validate`) for both platforms, and drafting MUST require its success.

The unsigned inputs of each platform MUST be built a second time by another job on its own runner, from the same commit, without a build
cache. The gate MUST list the files of both builds itself, with content, executable state and folders, and compare them; a report by a
producer MUST NOT stand in for this. No installer may be signed before its two builds were found equal.

#### Scenario: Both platforms always
- **WHEN** the installer is RELEASE
- **THEN** both platforms are built and signed and the gate validates both

#### Scenario: Gate rejects evidence
- **WHEN** `release_gate.py validate` reports an incomplete bundle
- **THEN** the gate job fails and nothing is drafted

#### Scenario: Builds differ
- **WHEN** one file of the second build differs from the first in content or executable state, or exists in only one of them
- **THEN** the gate fails before signing, and its report names the file

#### Scenario: Second build is absent
- **WHEN** the producer reports two equal builds and the output of the second job is missing or names another commit
- **THEN** the gate fails before signing

### Requirement: Combined release notes
Release notes SHALL start with a table listing every release component, its version, and whether it is new or unchanged since a named release, followed by each new component's changelog section and download verification instructions. While Gate B or Gate D is not accepted, the block of the requirement *Open gates are shown before the approval* MUST follow the table.

#### Scenario: Notes list carried versions
- **WHEN** release `2026.11.20` builds only Android 0.2.0 while the extension and installers stay at 0.1.0 since `2026.11.09`
- **THEN** the table shows Android 0.2.0 as new and the others as unchanged since `2026.11.09`
