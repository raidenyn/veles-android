## ADDED Requirements

### Requirement: Gate B is decided on the Gate D matrix
The Gate D matrix MUST hold one row for each required row of Gate B, with its id, and its own Gate B decision (owner decision, 2026-12-29).
Such a row MAY reuse evidence of a later change when it says why this evidence shows the case and what it does not show. `docs/gate-b/matrix.json`
MUST NOT be changed by this mapping: it stays the record of the runs that its own procedure requires. The runbook MUST point to the Gate D
matrix.

#### Scenario: Case is missing in the mapping
- **WHEN** the Gate D matrix lacks a row for a required Gate B row
- **THEN** its validator fails and names the row

#### Scenario: Later evidence shows the case
- **WHEN** a Gate C run on the same platform shows the case and the row names that evidence, its commit and why it holds
- **THEN** the row is valid as reused, and `docs/gate-b/matrix.json` still says `NOT RUN`
