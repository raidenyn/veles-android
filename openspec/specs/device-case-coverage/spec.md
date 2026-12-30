# device-case-coverage Specification

## Purpose
Say which checks of the device cases automated tests cover, so that a change runs on real devices only what no test shows.

## Requirements

### Requirement: Every check of a device case has a row
The repository SHALL hold one table that has every device case and, for each entry of the case's `checks`, the automated tests that cover it, the reason why only a real device can show it, or both. The table MUST NOT hold any other kind of entry in place of a test or a reason.

#### Scenario: A case is added
- **WHEN** a case file is added or one of its `checks` is changed, and the table is not
- **THEN** a unit test fails and names the case and the check

#### Scenario: A row says nothing
- **WHEN** a row has neither a test nor a reason
- **THEN** the unit test fails and names the row

#### Scenario: A row promises a later test
- **WHEN** a row has a field that says that another task covers it
- **THEN** the unit test fails and names the field

### Requirement: The table names tests that exist
Each test in the table MUST be named by its file and its name. The check SHALL fail when the file does not exist or does not hold the name, and CI SHALL run the check also when only a file outside the extension that the table names has changed, an Android test included.

#### Scenario: A test is renamed
- **WHEN** a test that the table names gets another name
- **THEN** the unit test fails and names the row and the missing test

#### Scenario: Only an Android test changes
- **WHEN** a pull request changes only a file under `android/system-tests/` or a test of the app that the table names
- **THEN** CI runs the check of the table

### Requirement: A case counts as automated only when all its checks are covered
A case SHALL count as automated when every check has a test and none has a device reason or a known fault. `docs/device-runs.md` MUST list exactly these cases as the automated ones. An automated case SHALL stay in the full set, and its file MUST NOT be deleted.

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
A test that replays a recorded run SHALL name the record in the repository and take the order, the delays, the errors and the link ends from it. It MUST NOT contain a message, code or key of a real phone. A request of the page that the record does not answer MUST fail the test, unless the test says that the request stays open or names the recorded request of the same run whose answer it gets.

#### Scenario: The page asks more than was recorded
- **WHEN** the page posts one more connect to an address than the record has answers for
- **THEN** the test fails and names the record and the request

#### Scenario: The page asks later than in the record
- **WHEN** the page posts a request at another time than in the record
- **THEN** the answer comes after the recorded delay, counted from the request

#### Scenario: The page now asks what the recorded page did not
- **WHEN** the page posts a request that the record does not answer, and the test names a recorded request for it
- **THEN** the page gets that request's next recorded answer after its recorded delay

### Requirement: The tests of the device cases run in CI without devices
The tests that the table names SHALL run in CI on every pull request that changes the code they test. Unit tests MUST use an injected clock. A browser test MUST wait for a state and MUST NOT wait a fixed time.

#### Scenario: The host is killed in the browser test
- **WHEN** the browser test kills the simulated host
- **THEN** it goes on as soon as the new host reports that both phones signed in, and fails with the name of the state when a bound passes

### Requirement: The new tests notice broken product code
For each kind of test, extension replay, browser, native host, simulated Android and emulator, the change that adds it SHALL record at least one deliberate break of product code that made a new test fail.

#### Scenario: A deliberate break
- **WHEN** the page no longer drops an address after three failed tries
- **THEN** the replay of the stale address fails

#### Scenario: A deliberate break of the app
- **WHEN** the sharing service no longer asks Android to start it again
- **THEN** the emulator test of the ended process fails

### Requirement: What Android does to the app is checked on an emulator
A check of a device case about what Android does to the app SHALL name a test that runs on an emulator in CI. This holds for a force-stop, an ended process, a revoked permission and the lock screen. A test with a simulated Android SHALL NOT be the only test of such a check.

#### Scenario: Force-stop
- **WHEN** the app shares, holds a code and shows its own notification beside one of another app, and is force-stopped
- **THEN** its process has ended, the held code and its own notification are gone, the notification of the other app stays, and sharing is off until "Start again" is tapped

#### Scenario: Ended process
- **WHEN** the process of the sharing app crashes while the memory level is normal and the app is exempt from the idle limits
- **THEN** Android starts sharing again in a new process, no code from before is held, and both notifications stay

#### Scenario: Revoked permission
- **WHEN** the Bluetooth permission of the sharing app is revoked
- **THEN** its process ends, sharing does not come back until the permission is granted and "Start again" is tapped, no code from before is held, and both notifications stay

#### Scenario: Lock screen
- **WHEN** the phone holds a code under the default policy, and its display goes off, then shows the lock screen, then is unlocked
- **THEN** the code is refused in the first two states and offered in the third

### Requirement: An emulator test of the app runs outside its process
An emulator test that ends the app or locks the screen SHALL run outside the app's process and use the installed app. It MUST show the state before the action, so that it cannot pass on a state that was already there. It MUST wait for a named state with a bound and MUST NOT contain a fixed wait. It MUST tap a switch only after it has read that the switch is not yet in the wanted state. It MUST put back the settings of the emulator that it changes.

#### Scenario: The app ends
- **WHEN** a test force-stops or crashes the app
- **THEN** the test goes on and reads the state that Android left

#### Scenario: A state does not come
- **WHEN** the awaited state does not come within its bound
- **THEN** the test fails, names the state and prints the last things that Android did with the app's processes and services, without the text of a notification

#### Scenario: The screen changes between two reads
- **WHEN** the switch for sharing is on, sharing does not run, and "Start again" appears after the setup looked for it
- **THEN** the setup leaves the switch as it is and taps "Start again"

### Requirement: The locked phone is tested against its recorded run
A test on a simulated Android SHALL replay the recorded run of the locked phone through the app's own dependency graph: the recorded lock states, the recorded arrival of the code and the recorded pulls, at their recorded times. Each pull MUST get the recorded result, and the test MUST take the expected results from the record. The clock MUST be the simulated one.

#### Scenario: The recorded run
- **WHEN** the recorded lock states, arrival and pulls are replayed
- **THEN** the answers are the recorded ones: blocked, blocked, the code, and nothing after its expiry

#### Scenario: The phone sleeps until the expiry
- **WHEN** ten minutes pass in deep sleep after a code arrived
- **THEN** a pull gets no code

### Requirement: The emulator tests fix the states of Android that decide a restart
An emulator test that ends the app MUST NOT leave to chance whether Android starts the app's service again. All these tests SHALL run with a normal memory level. The test of the ended process SHALL also exempt the app from the idle limits, for a limited time and in no other test.

#### Scenario: Priorities are computed before the new process has reported
- **WHEN** Android computes the priorities of all processes after the crash and before the new process of the app has reported
- **THEN** the test of the ended process still passes

#### Scenario: The emulator is short of memory
- **WHEN** the tests run right after the emulator was booted
- **THEN** Android does not put off the restart because of the memory level

#### Scenario: The limits are put back
- **WHEN** a test has ended, passed or failed
- **THEN** the memory level is Android's own again and the app is not exempt from the idle limits
