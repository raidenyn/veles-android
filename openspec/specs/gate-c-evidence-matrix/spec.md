# gate-c-evidence-matrix Specification

## Purpose

The committed Gate C evidence matrix, its validator and the adjudication rules under which only the release owner accepts Gate C.

## Requirements

### Requirement: One matrix records the Gate C evidence
`docs/gate-c/matrix.json` MUST have a row for each case that Gate C needs, on each platform it applies to. A row MUST
state its case, its claim, its status and what it does not show. A validator MUST fail when a required row is
missing, when a field is missing or unknown, when an evidence file does not exist, or when a checksum differs. It
MUST run in the docs checks.

#### Scenario: Required row is missing
- **WHEN** the matrix lacks a required row
- **THEN** the validator fails and names it

#### Scenario: Evidence file changed
- **WHEN** a committed evidence file no longer matches its checksum
- **THEN** the validator fails and names the file

### Requirement: Each status needs its proof
A row MUST have one of the statuses `NOT RUN`, `PASS`, `FAIL`, `REUSED`, `AUTOMATED` and `EXCEPTION`, and the validator MUST
refuse a row that lacks the proof of its status. A fake or simulated result MUST NOT be recorded as `PASS`.

#### Scenario: Pass or fail
- **WHEN** a row says `PASS` or `FAIL`
- **THEN** it names the commit under test, the evidence files, the identities of app, extension, host, operating systems, Chrome and adapter, the clock method, the time and the adjudication

#### Scenario: Reused, automated, not run
- **WHEN** a row says `REUSED`, `AUTOMATED` or `NOT RUN`
- **THEN** it names, in this order: the evidence files, their commit and why they still hold; the test and its CI job; the reason

#### Scenario: Pass without an adjudication
- **WHEN** a row says `PASS` and names no adjudication
- **THEN** the validator fails

#### Scenario: Exception without the owner's words
- **WHEN** a row says `EXCEPTION` and does not quote the owner
- **THEN** the validator fails

### Requirement: Only the release owner decides Gate C
The matrix's decision MUST stay `OPEN` until the owner's recorded words accept or reject it. `ACCEPTED` MUST require these
words, their date and place, and no row with `NOT RUN` or `FAIL`. No tool may write a decision or a status.

#### Scenario: Open row
- **WHEN** the decision is `ACCEPTED` and a row says `FAIL`
- **THEN** the validator fails

#### Scenario: Complete matrix without a decision
- **WHEN** all rows have their proof and the owner has not decided
- **THEN** the validator passes and the decision is `OPEN`

### Requirement: Locked phone run is judged from its times
A tool MUST judge the run with the locked phone from recorded times. It MUST pass only when the phone was locked from the
start until the unlock, the event arrived 20 minutes after the start within 1 minute, a pull while locked got the
phone-state answer without an event, no push was sent before the retrieval, the event was retrieved after the
unlock and before its expiry, and the event was gone from the phone and from the page after its expiry. The
expiry MUST be 10 minutes after the arrival.

#### Scenario: Retrieval after the unlock
- **WHEN** the event arrives at minute 20 under the default policy, a pull at minute 22 is refused, and the phone is unlocked at minute 24 and pulled again
- **THEN** the event is retrieved, and the run passes after its expiry at minute 30 was shown

#### Scenario: Phone was unlocked early
- **WHEN** a recorded state before the event says that the phone was unlocked
- **THEN** the run fails

### Requirement: Adjudication is independent and evidence is clean
An agent or person that ran none of the cases MUST adjudicate the raw records. Committed evidence MUST NOT contain a
code, a key, an installation id, a raw handle, a Bluetooth address, a phone label, an account name or a serial number.
Each evidence folder of this gate MUST have a manifest with the commit under test, and each folder that the matrix cites MUST
have a checksum file. Raw records of older folders MUST NOT change.

#### Scenario: Evidence with an address
- **WHEN** a file in the evidence folder contains a Bluetooth address
- **THEN** the validator fails and names the file

### Requirement: Recorded evaluators stay tied to their results
A check MUST fail when an evaluator file of the strict background check differs from its recorded state without a recorded reason.
Recorded provenance MUST name a revision only when the evaluator files are tracked in that checkout. The analysis
of two connected computers MUST refuse a capture that is incomplete, unclean, has an unsuccessful status or lacks an
expected callback, and MUST say which.

#### Scenario: Evaluator changed silently
- **WHEN** an evaluator file changes and the hash record does not
- **THEN** the check fails and names the file

#### Scenario: Copied outside the repository
- **WHEN** the evaluator runs from an untracked copy inside another repository
- **THEN** the recorded revision is empty

#### Scenario: Incomplete capture
- **WHEN** the capture is truncated or a callback is missing
- **THEN** the analysis fails with a message that names the problem
