# connections-screen Specification

## Purpose

Defines the Android Connections screen: how the user turns desktop sharing on, pairs and removes devices, chooses when
codes may be sent, recovers from unreadable trust and reaches the screen from Home and the sharing notification.

## Requirements

### Requirement: Entry and navigation
The Home screen MUST show a Desktop Sharing card that opens the Connections screen. The bottom navigation MUST keep
exactly its three destinations, and MUST NOT be shown on the Connections screen. Back from the Connections screen
MUST lead to Home.

#### Scenario: Open from Home
- **WHEN** the user taps the Desktop Sharing card
- **THEN** the Connections screen opens without a bottom bar, and Back returns to Home

#### Scenario: Three destinations
- **WHEN** the bottom bar is shown
- **THEN** it has exactly Home, Templates and Test

### Requirement: Preference and actual state are separate
The sharing switch MUST show only the stored preference. A separate text MUST show the published availability. The
screen MUST NOT say that sharing runs unless the availability is `Advertising`, whatever the preference is.

#### Scenario: On but not running
- **WHEN** the preference is on and the availability is `Disabled`, `Unsupported`, `PermissionRequired`,
  `BluetoothOff` or `Failed`
- **THEN** the switch is on and the text says that sharing is not running

#### Scenario: Start refused
- **WHEN** the user turns the switch on while Bluetooth is off
- **THEN** the switch stays off, the text says that Bluetooth is off, and no service runs

#### Scenario: Turn off
- **WHEN** the user turns the switch off in any state
- **THEN** the preference is off, the service stops if it ran, and the state is `Disabled`

### Requirement: Fitting action for each problem
For each problem the screen MUST offer the action that can solve it: for `PermissionRequired` the permission request,
or the app settings once Android no longer shows the request; for `BluetoothOff` the system request to turn on
Bluetooth; for `Failed`, and for `Disabled` with the preference on, a new start. `Unsupported` MUST offer no action
and MUST say that this phone cannot share. A granted permission or Bluetooth turned on through the action MUST
continue with the start.

#### Scenario: Permission no longer requestable
- **WHEN** a permission request ends denied and Android would not show it again
- **THEN** the action opens the app settings

#### Scenario: Bluetooth turned on through the action
- **WHEN** the user accepts the system request to turn on Bluetooth
- **THEN** sharing starts without another tap

#### Scenario: Unsupported phone
- **WHEN** the availability is `Unsupported`
- **THEN** the text says that this phone cannot share and no action is offered

### Requirement: Pair a device
Pair device MUST be available only while the availability is `Advertising`; otherwise the screen MUST say that
sharing must run first. The action MUST open the phone's single pairing window and show its six-digit code with the
remaining time, counted down each second. The user MUST be able to cancel while the code is shown.

#### Scenario: Code and countdown
- **WHEN** the user taps Pair device while sharing runs
- **THEN** the six digits and the remaining time are shown, and the time decreases

#### Scenario: Cancel
- **WHEN** the user cancels
- **THEN** the window is closed, the code disappears and Pair device is offered again

#### Scenario: Sharing not running
- **WHEN** the availability is not `Advertising`
- **THEN** Pair device cannot be used and the screen says that sharing must be running

#### Scenario: Return to an open window
- **WHEN** the user leaves the screen while a window is open and returns before it expires
- **THEN** the same code and the remaining time are shown

### Requirement: Pairing result is visible
When a window ends, the screen MUST show why, without the code: expired after 300 s; finishing after the code was
accepted; paired, with the fingerprint in the form of OTP2-REC-011 and a request to compare it; or not finished when
no result arrives within 30 s after the code was accepted. Expired and not finished MUST offer a new start.

#### Scenario: Expiry
- **WHEN** 300 s pass with the screen visible
- **THEN** within the next second the code is gone and the screen says that it expired

#### Scenario: Paired
- **WHEN** the other device entered the code and its record is stored
- **THEN** the screen shows the pair fingerprint, and the device appears in the list

#### Scenario: Not finished
- **WHEN** the code was accepted and no fingerprint arrives for 30 s
- **THEN** the screen says that pairing did not finish and that a device already in the list must be removed first

#### Scenario: Result of an earlier window
- **WHEN** a second window ends without a result after a first one had paired
- **THEN** the fingerprint of the first is not shown

#### Scenario: Late result of an earlier window
- **WHEN** the fingerprint of an earlier window arrives while a new window is open
- **THEN** the new window and its code stay, and the fingerprint is not shown as its result

### Requirement: Code protection on screen
The code MUST NOT be part of any view-model state, saved state, log, notification or broadcast. While it is shown the
window MUST be marked secure, so that screenshots and the recent-apps preview do not contain it, and the mark MUST be
removed when the code is gone.

#### Scenario: Secure while shown
- **WHEN** the code appears and later disappears
- **THEN** the window has the secure flag exactly while the code is shown

#### Scenario: State snapshot
- **WHEN** the view-model state is printed while a code is shown
- **THEN** it does not contain the code

### Requirement: Paired device lists
The screen MUST list all paired devices in two groups, connected and not connected, also while sharing is off. Each
entry MUST show the name or, when the name is empty, the device type, and MUST say when its setup is not finished.
The list MUST follow a new pairing, a connect, a disconnect and a removal without a user action. With no device it
MUST say so.

#### Scenario: Connected and other devices
- **WHEN** two devices are paired and one has an authenticated session
- **THEN** that one is in the connected group and the other is not

#### Scenario: Disconnect
- **WHEN** the session of a connected device ends while the screen is visible
- **THEN** the device moves to the other group

#### Scenario: Sharing off
- **WHEN** sharing is off and devices are paired
- **THEN** all are listed as not connected

#### Scenario: Unsafe name
- **WHEN** a device name contains line breaks or text-direction characters
- **THEN** it is shown on one line without them

### Requirement: Device details and removal
Tapping a device MUST show its name, type, connection, fingerprint, pairing time and last connection. Removal MUST
need a confirmation that names the device and shows its fingerprint. A confirmed removal MUST delete the trust record
of exactly that device in every case where storage works, MUST ask a connected device to remove this phone too, and
MUST then say whether the other device may still list this phone. Removal MUST also work while sharing is off.

#### Scenario: Not confirmed
- **WHEN** the user opens the removal dialog and cancels
- **THEN** nothing is removed

#### Scenario: Same name
- **WHEN** two devices have the same name and one is removed
- **THEN** the dialog shows that device's fingerprint and only its record is deleted

#### Scenario: Connected device answers
- **WHEN** a connected device is removed and answers the request
- **THEN** both records are gone and the screen says that both sides removed the pairing

#### Scenario: No answer or not connected
- **WHEN** the device does not answer in time or is not connected
- **THEN** the record on this phone is deleted and the screen says that the other device may still list this phone

#### Scenario: Screen left during removal
- **WHEN** the user leaves the screen after confirming
- **THEN** the removal still completes

#### Scenario: Storage fails
- **WHEN** the record cannot be deleted
- **THEN** the screen says that the removal failed, and shows the device again or, when trust cannot be read, the
  state for unreadable trust

### Requirement: Delivery policy selection
The screen MUST show the three delivery policies with the current one selected, `Unlocked only` by default, and store
a new choice. `Always` MUST need a confirmation that says codes can be sent while the phone is locked.

#### Scenario: Change
- **WHEN** the user selects `Display on`
- **THEN** it is stored and still selected after an app restart

#### Scenario: Always not confirmed
- **WHEN** the user selects `Always` and cancels the confirmation
- **THEN** the earlier policy stays stored and selected

### Requirement: Unreadable trust
When trust cannot be read, the screen MUST say that paired devices cannot connect and that pairing again is needed,
MUST NOT show an empty list instead, and MUST offer a reset. The reset MUST need a confirmation that says that all
devices must be paired again. The text MUST NOT suggest that anything is erased without the user.

#### Scenario: Key lost
- **WHEN** the identity key is missing and the records survive
- **THEN** the screen shows the error with the reset action and no device list

#### Scenario: Reset confirmed
- **WHEN** the user confirms the reset
- **THEN** trust and the identity are discarded, the error disappears, and a device can be paired

#### Scenario: Reset not confirmed
- **WHEN** the user cancels the reset
- **THEN** nothing is deleted

#### Scenario: Healthy trust
- **WHEN** trust can be read and no reset has failed
- **THEN** no reset is offered

#### Scenario: Readable again
- **WHEN** a storage failure was reported and a later read of the devices succeeds
- **THEN** the error and the reset disappear, the devices are listed, and a device can be paired

#### Scenario: Checked again
- **WHEN** the error is shown and the user returns to the screen or taps the reset action
- **THEN** the devices are read again, and the reset is confirmed only when the error remains

#### Scenario: Reset failed
- **WHEN** a confirmed reset fails, also when the devices can still be read
- **THEN** the error and the reset stay until a reset completes

### Requirement: Foreground notification
The sharing notification MUST open the Connections screen, whether or not the app is open, and MUST show the number of
devices with an authenticated session. It MUST NOT contain an OTP, a pairing code, a device name or a fingerprint. It
MUST NOT remain or reappear after sharing stopped.

#### Scenario: Tap
- **WHEN** the user taps the notification with the app closed, or open on another screen
- **THEN** the Connections screen is shown once, and Back leads to Home

#### Scenario: Count
- **WHEN** a device connects and later disconnects
- **THEN** the text changes to one connected device and back to none

#### Scenario: Stopped
- **WHEN** sharing stops while a session closes
- **THEN** no sharing notification remains

### Requirement: Accessible on supported sizes
Every control MUST have a label or text for a screen reader and a touch target of at least 48 dp. Section titles MUST
be headings, and a change of the sharing state or pairing result MUST be announced, but not each second of the
countdown. The code MUST be read digit by digit. All content MUST be reachable at a width of 320 dp and at a font
scale of 2.0.

#### Scenario: Small screen with large font
- **WHEN** the screen is shown at 320 dp width and font scale 2.0
- **THEN** every control can be scrolled to and used, and no text of a control is cut off

#### Scenario: Code for a screen reader
- **WHEN** a screen reader reads the code `042917`
- **THEN** it reads six single digits

### Requirement: A refused device is explained
While sharing is on and a device was refused because eight devices are connected, the Connections screen MUST say that
eight is the limit, that another device was refused, and that disconnecting one makes room. The text MUST be announced
politely to a screen reader. It MUST disappear when a connected device disconnects or sharing stops. It MUST NOT show an
address or a name of the refused device.

#### Scenario: Ninth device is refused
- **WHEN** eight devices are connected and a ninth is refused
- **THEN** the screen shows the limit and the next step, and the connected devices stay connected

#### Scenario: Room is available again
- **WHEN** one of the eight devices disconnects
- **THEN** the text disappears

#### Scenario: Sharing stops
- **WHEN** the text is shown and sharing stops
- **THEN** the text disappears, and it is not shown when sharing starts again
