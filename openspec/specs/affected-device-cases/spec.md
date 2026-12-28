# affected-device-cases Specification

## Purpose

Define how the device cases that a change affects are named, so that a change to the contract with real devices is checked in minutes.

## Requirements

### Requirement: A command names the affected device cases
The repository SHALL have a command that takes a base commit and names the device cases that the changes since then affect.
It MUST count commits, uncommitted edits and new untracked files, and MUST count a moved file at its old and its new place.
It MUST NOT touch a device. A base that does not exist MUST be an error that names it.

#### Scenario: Change of the phone's Bluetooth server
- **WHEN** only `SharingGattServer.kt` changed since the base
- **THEN** the command names `smoke`, `stop-app` and `delivery` and the topic that led to them

#### Scenario: Uncommitted new file
- **WHEN** a new source file of the native host is not committed yet
- **THEN** the command names the cases of its area

#### Scenario: Change outside the contract
- **WHEN** only documentation and a settings screen changed
- **THEN** the command says that no device case is affected and ends without an error

### Requirement: A committed table maps source paths to cases
The mapping SHALL be one committed table. Every root of the contract with real devices MUST have a row for all of its files, so
that a new or renamed file leads to cases without an edit of the table. A row without cases MUST say why its files are outside
the contract. The command MUST warn about a row whose pattern matches no file.

#### Scenario: Each area of the contract
- **WHEN** a file changes in Bluetooth on the phone, a Windows or macOS backend, Android system behaviour, the start of the host, the installers, or the message format, pairing and session setup
- **THEN** the command names at least one case for each of them

#### Scenario: Case that no path reaches
- **WHEN** a case that is not automated has no path in the table, and the table does not say why it is never chosen
- **THEN** a unit test fails and names the case

#### Scenario: Unknown case in the table
- **WHEN** the table names a case without a file
- **THEN** a unit test fails and names it

### Requirement: Cases that automated tests cover are not chosen
The command MUST NOT choose a case that counts as automated, and MUST list it as covered by automated tests. It MUST name an
affected case that fails on that computer because of a known fault with its issue, and MUST NOT put it into the command that runs the cases.

#### Scenario: Automated case
- **WHEN** a change affects `force-stop`, which counts as automated
- **THEN** the command lists it as covered and does not put it into the run

#### Scenario: Known fault
- **WHEN** a change affects a case whose row names a fault
- **THEN** the command names the case and the issue apart from the cases to run

#### Scenario: Fault on one platform
- **WHEN** the fault of an affected case holds on Windows only and the run is on macOS
- **THEN** the case is in the run

### Requirement: The command says how to run the cases and how long it takes
The command SHALL print the cases to run, the expected seconds of each and of the whole run, the extra time of the rehearsals
that long cases need, and one command that runs them in one session. It MUST choose one computer for shared code, and the
computer of the platform for code of one platform. It MUST say when the expected time is above 5 minutes, and MUST mark a time that was not measured on that computer.

#### Scenario: Code of one platform
- **WHEN** only the macOS backend changed
- **THEN** the printed command runs on macOS

#### Scenario: Code of one platform and shared code
- **WHEN** the macOS backend and shared code changed
- **THEN** one command runs all cases on macOS

#### Scenario: Code of both platforms
- **WHEN** both backends changed
- **THEN** there is one command for each computer

#### Scenario: Long area
- **WHEN** a change affects the cases about ending links
- **THEN** the command prints their expected time and says that it is above 5 minutes

### Requirement: Pairing is checked on paired phones
There SHALL be a case that removes a paired phone, pairs it again over the radio and receives a code of it. The command MUST choose
it for a change of the pairing, and MUST NOT choose a case that needs phones without a pairing. When the case fails, the phone MUST be paired again.

#### Scenario: Change of the pairing
- **WHEN** a change touches the pairing code of the extension
- **THEN** the command names `pair-again` and not `pair-phones`

#### Scenario: Failure after the removal
- **WHEN** the case fails after the phone was removed
- **THEN** the tool pairs the phone again before it ends

### Requirement: A short smoke case runs with every contract change
There SHALL be one short case that connects both phones, receives a code, loses the connection, recovers and receives a code of
the other phone. The command MUST put it first when a change touches the contract, also when automated tests cover all other affected cases. It MUST
need no rehearsal.

#### Scenario: Only covered cases are affected
- **WHEN** a change affects the lock state only, whose cases are automated
- **THEN** the command chooses the smoke case and lists the others as covered

#### Scenario: Recovery fails
- **WHEN** a phone does not connect again after the lost connection
- **THEN** the smoke case is not clean and names the awaited state
