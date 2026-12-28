# native-bridge-acceptance Specification

## Purpose
How the acceptance runs of the Native Messaging host are recorded and judged: complete evidence files, the
source anchor, what counts as a measurement on Windows and macOS, the acceptance matrix, the owner's decision and
what published evidence must not hold.

## Requirements

### Requirement: An evidence file is complete and is what was used
The acceptance driver MUST write each evidence file completely, MUST NOT replace an existing file, and MUST compare the
file with the intended bytes after writing. The test manifest in a record MUST be read back from the place where Chrome
reads it.

#### Scenario: A write stores only a part
- **WHEN** the operating system stores fewer bytes than asked
- **THEN** the driver writes the rest, and the recorded hash is the hash of the whole file

#### Scenario: The manifest on disk differs
- **WHEN** the registered manifest file does not equal the manifest that the driver made
- **THEN** the case is `BLOCKED` and the bridge is not started

### Requirement: The source anchor binds symlinks inside the repository
The source anchor MUST include each tracked symlink by its link text when its target is inside the repository and part of
the anchored files. It MUST refuse any other symlink. The same commit MUST give the same anchor on Linux, macOS and Windows.

#### Scenario: Link inside the repository
- **WHEN** the tree holds a tracked link to a tracked folder of the same repository
- **THEN** the anchor is made, and it changes when the link text changes

#### Scenario: Link out of the repository
- **WHEN** a link is absolute, leaves the repository, or points to a file that the anchor does not cover
- **THEN** no anchor is made

### Requirement: A missing measurement blocks a case
The driver MUST record a case as `BLOCKED` when a required action, control or observation was not measured. A failed query, a
measurement after the bridge has ended, or an empty answer without a control MUST NOT count as "nothing observed".

#### Scenario: Endpoint query after the end
- **WHEN** the bridge ends before its endpoints were read
- **THEN** the observation is missing and the case is `BLOCKED`

#### Scenario: Old phone data after a refused record
- **WHEN** the phone's write counter was not sampled after the bridge had refused a record
- **THEN** "no writes" is not measured and the case is `BLOCKED`

#### Scenario: The phone only asked for the end of a link
- **WHEN** Android reported no end of phone A's link after the command to end it
- **THEN** the link does not count as released

#### Scenario: Window check without a control
- **WHEN** the window check does not find the known test window
- **THEN** the observation is missing and the case is `BLOCKED`

### Requirement: Windows writes come from the audit log
On Windows the driver MUST observe writes to files and registry of the bridge process from before its start until the
observation. The monitor MUST show control writes of a known process first, MUST detect lost or overwritten events, and MUST restore
and read back every audit setting that it changed, also after an error. An access that was only requested MUST NOT be
reported as a write, and MUST NOT be ignored.

#### Scenario: An empty registry key
- **WHEN** a Windows result about registry writes is recorded
- **THEN** the record names that the creation of an empty key leaves no audit event, and the matrix row says it

#### Scenario: The bridge writes outside the test folders
- **WHEN** the log holds a write of the bridge process outside the test folders
- **THEN** the observation is a violation and the case fails

#### Scenario: The log wraps while it is read in time
- **WHEN** old events are overwritten after the monitor has read them
- **THEN** the observation is valid

#### Scenario: Events were lost
- **WHEN** an event was overwritten before the monitor read it, or Windows reports dropped audit events
- **THEN** the case is `BLOCKED`

#### Scenario: Settings of an earlier run remain
- **WHEN** a saved copy of the settings from an unfinished run exists
- **THEN** the monitor does not start, and names the command that restores them

### Requirement: The macOS comparison states its limit
On macOS the driver MUST compare files and app registration before the start and after the observation. Its result without a difference
MUST be `none_left_in_compared_places`, with the list of the compared places and the number of differences that nobody can attribute. The validator MUST accept this result only for a
case whose definition names this method and the owner's decision.

#### Scenario: A folder that macOS refuses
- **WHEN** a folder of a shared place cannot be read and its path does not name the bridge
- **THEN** it is listed as not compared; a refused place of the run's own, or one that names the bridge, blocks the case

#### Scenario: Nothing was left
- **WHEN** the comparison finds no difference
- **THEN** the result is `none_left_in_compared_places`, and the row says that a file which was written and removed is not shown

#### Scenario: The weaker result on Windows
- **WHEN** a Windows record holds `none_left_in_compared_places`
- **THEN** the validator refuses it

### Requirement: A relay run never stands alone
A record MUST say whether Chrome started the bridge itself or through the recording relay. A relay run MUST name the relay's hash. A
case with an abrupt end MUST have a complete relay run and a run without the relay that lacks only the last output and the
closing of the output. No other case MUST use the relay.

#### Scenario: Only the relay run exists
- **WHEN** a row of an abrupt end is `PASS` with a relay run only
- **THEN** the matrix check fails

#### Scenario: Run without the relay
- **WHEN** a run without the relay measured everything but the last output and the closing of the output
- **THEN** the validator's verdict is `PARTIAL`, never `PASS`

### Requirement: A native code names its source
A native error code in a record MUST name where it was read. A code that was read from the operating system beside the bridge MUST NOT be
described as an output of the bridge.

#### Scenario: Radio off on Windows
- **WHEN** the radio is off and the bridge reports `radio_off`
- **THEN** the record holds the radio state that Windows reported in the same period, its source, and the bridge's own code and stage

### Requirement: Each row of the acceptance matrix needs its proof
The matrix check MUST accept `PASS` only with committed evidence whose validation gives the verdict that the row needs and with a
separate adjudication, `EXCEPTION` only with the owner's words, their date and what is not shown, and `BLOCKED`, `NOT RUN` and
`FAIL` only with a reason. It MUST run in CI.

#### Scenario: Pass with changed evidence
- **WHEN** a file of a row's evidence no longer matches its hash
- **THEN** the matrix check fails

#### Scenario: Exception without the owner's words
- **WHEN** a row is `EXCEPTION` and quotes nobody
- **THEN** the matrix check fails

### Requirement: Only the owner closes the acceptance matrix
The matrix decision MUST stay `OPEN` until the owner's words are recorded. `ACCEPTED` MUST require these words, their date, and no
row with `BLOCKED`, `NOT RUN` or `FAIL`. No tool MUST write a decision or a row status.

#### Scenario: An open row
- **WHEN** the decision is `ACCEPTED` and one row is `BLOCKED`
- **THEN** the matrix check fails

### Requirement: Published evidence holds no private data
A record MUST replace raw handles by aliases, and MUST store phone, adapter, account and label identities only as hashes with a secret
key that is not published. It MUST NOT hold account names, serial numbers, addresses, or the name in a signing certificate. Raw logs of the whole
computer MUST NOT be published.

#### Scenario: A handle in an event
- **WHEN** an event with a connection handle is recorded
- **THEN** the file holds an alias, and the same handle has the same alias in the whole run

#### Scenario: Scan before publication
- **WHEN** the known private values of a run are searched in its evidence folder
- **THEN** none is found
