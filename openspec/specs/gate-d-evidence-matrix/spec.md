# gate-d-evidence-matrix Specification

## Purpose

How the evidence of Gate D, the findings of its review, the pairing benchmark and the decision of the owner are recorded and checked.

## Requirements

### Requirement: One matrix records the Gate D evidence
`docs/gate-d/matrix.json` MUST have a row for each case of Gate D, and for each required Gate B row. The rules of `gate-c-evidence-matrix` for fields, proof,
evidence files and checksums MUST apply. The validator MUST run in the docs checks and use only the standard library.

#### Scenario: Required row is missing
- **WHEN** the matrix lacks the row of a required case
- **THEN** the validator fails and names it

#### Scenario: Case that needs the signed candidate
- **WHEN** no signed candidate exists yet
- **THEN** its rows say `NOT RUN` with the reason, and the validator passes while the decision is `OPEN`

### Requirement: Each finding has an outcome that can be checked
The reports of each review round MUST be kept with checksums, and `docs/gate-d/findings.json` MUST have one entry for each finding with its severity and outcome. A
fixed finding MUST name its automated tests and the later round that checked the fix. A rejected finding MUST have a reason that a later round accepted. A finding that the owner
closed MUST have the owner's words and their date. A finding without one of these is open.

#### Scenario: Fixed without a test
- **WHEN** an entry says fixed and names no existing test file
- **THEN** the validator fails and names the finding

#### Scenario: Fix was not checked again
- **WHEN** an entry says fixed and names no later round
- **THEN** the validator fails and names the finding

#### Scenario: Open finding beside a finished review
- **WHEN** a finding is open and the row of its part says that the review is finished
- **THEN** the validator fails

### Requirement: The review record says who reviewed what
The row of a reviewed part MUST name the reviewer, the reviewed commit and the reports. The matrix MUST say that the reviewers are AI models and no external auditors, as the owner's
exception, which model declined which part, and that Claude models wrote much of the code that a Claude model reviewed.

#### Scenario: Reviewed part
- **WHEN** a part was reviewed without an open finding
- **THEN** its row has the status `REVIEWED`, which names commit, reviewer and reports

#### Scenario: Review with an open finding
- **WHEN** a reviewed part has an open finding
- **THEN** its row says `FAIL` with the same fields, and needs none of the fields of a device run

#### Scenario: Status in another gate
- **WHEN** the Gate C matrix uses `REVIEWED`
- **THEN** its validator fails

### Requirement: Only the owner decides the gates
The matrix MUST hold two decisions, Gate B and Gate D. Each MUST stay `OPEN` until the owner's recorded words accept or reject it, and no tool may write a decision or a status. An
accepted Gate B MUST have no Gate B row with `NOT RUN` or `FAIL`. An accepted Gate D MUST have no such row at all, and an accepted Gate B.

#### Scenario: Gate D before Gate B
- **WHEN** Gate D says `ACCEPTED` and Gate B says `OPEN`
- **THEN** the validator fails

#### Scenario: Open finding
- **WHEN** Gate D says `ACCEPTED` and a review row says `FAIL`
- **THEN** the validator fails

### Requirement: The pairing benchmark is judged from its times
A tool MUST judge the time that one endpoint needs for its own work in a pairing. A device MUST pass only with 100 measured pairings, after a warm-up, each below 1000 ms. The record
MUST name the device, its system and the commit. No test may measure real time.

#### Scenario: One slow pairing
- **WHEN** 99 pairings took 40 ms and one took 1000 ms
- **THEN** the device fails

#### Scenario: Too few pairings
- **WHEN** the record holds 99 times
- **THEN** the device fails
