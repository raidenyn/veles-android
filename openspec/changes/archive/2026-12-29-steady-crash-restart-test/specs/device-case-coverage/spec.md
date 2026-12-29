## ADDED Requirements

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

## MODIFIED Requirements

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
