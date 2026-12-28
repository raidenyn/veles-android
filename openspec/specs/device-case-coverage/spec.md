# device-case-coverage Specification

## Purpose
Say which checks of the device cases automated tests cover, so that a change runs on real devices only what no test shows.

## Requirements

### Requirement: Every check of a device case has a row
The repository SHALL hold one table that has every device case and, for each entry of the case's `checks`, the automated tests that cover it, the reason why only a real device can show it, or both. A check about Android that has no entry yet MUST be marked as such.

#### Scenario: A case is added
- **WHEN** a case file is added or one of its `checks` is changed, and the table is not
- **THEN** a unit test fails and names the case and the check

#### Scenario: A row says nothing
- **WHEN** a row has neither a test, nor a reason, nor the mark for Android
- **THEN** the unit test fails and names the row

### Requirement: The table names tests that exist
Each test in the table MUST be named by its file and its name. The check SHALL fail when the file does not exist or does not hold the name, and CI SHALL run the check also when only a file outside the extension that the table names has changed.

#### Scenario: A test is renamed
- **WHEN** a test that the table names gets another name
- **THEN** the unit test fails and names the row and the missing test

### Requirement: A case counts as automated only when all its checks are covered
A case SHALL count as automated when every check has a test and none has a device reason, a mark for Android or a known fault. `docs/device-runs.md` MUST list exactly these cases as the automated ones. An automated case SHALL stay in the full set, and its file MUST NOT be deleted.

#### Scenario: One check needs a device
- **WHEN** one check of a case has a test and also a device reason
- **THEN** the case is not automated, and a change to its behaviour runs it on a device

#### Scenario: The list and the table differ
- **WHEN** `docs/device-runs.md` lists a case that the table does not show as automated, or leaves one out
- **THEN** the unit test fails and names the case

#### Scenario: A known fault
- **WHEN** a check fails on a device because of a fault that is not fixed
- **THEN** its row names the issue, and the case is not automated

### Requirement: Replay tests use recorded runs
A test that replays a recorded run SHALL name the record in the repository and take the order, the delays, the errors and the link ends from it. It MUST NOT contain a message, code or key of a real phone. A request of the page that the record does not answer MUST fail the test, unless the test says that the request stays open.

#### Scenario: The page asks more than was recorded
- **WHEN** the page posts one more connect to an address than the record has answers for
- **THEN** the test fails and names the record and the request

#### Scenario: The page asks later than in the record
- **WHEN** the page posts a request at another time than in the record
- **THEN** the answer comes after the recorded delay, counted from the request

### Requirement: The tests of the device cases run in CI without devices
The tests that the table names SHALL run in CI on every pull request that changes the code they test. Unit tests MUST use an injected clock. A browser test MUST wait for a state and MUST NOT wait a fixed time.

#### Scenario: The host is killed in the browser test
- **WHEN** the browser test kills the simulated host
- **THEN** it goes on as soon as the new host reports that both phones signed in, and fails with the name of the state when a bound passes

### Requirement: The new tests notice broken product code
For each kind of test, extension replay, browser and native host, the change that adds it SHALL record at least one deliberate break of product code that made a new test fail.

#### Scenario: A deliberate break
- **WHEN** the page no longer drops an address after three failed tries
- **THEN** the replay of the stale address fails
