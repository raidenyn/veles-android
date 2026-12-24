# OTP-16 device run — 2026-12-24

The Connections screen on two phones, and with a computer running Chrome.

## Under test

| Item | Value |
| --- | --- |
| Branch | `feat/98-otp-16-add-android-desktop-sharing-and-c` |
| Commit under test | `8bdb6184` for the phone checks, `bc6057fd` for the computer checks and the instrumented screen tests |
| APK | fixture build, `me.nagaev.veles.otp23`, installed in place with `adb install -r` |
| Signing certificate SHA-256 (built, and found in both installed APKs before the install) | `9ef3104b934a37b111726ff91c7cb5ec5affc0e8b6a90742ed0bc55501969df9` |
| Phones | OnePlus 6T (A6013) and NE2215, both Android 15 |

## Observed

"Shell" means `adb shell` stood in for the user's own action.

| Check | OnePlus 6T | NE2215 |
| --- | --- | --- |
| Turn on with the permission missing | system dialog | system dialog |
| Denied | "Allow nearby devices" after the first denial, "Open app settings" after the second | "Open app settings" after one denial that followed a revoke in Settings |
| Settings action opens the app's settings page | pass | pass |
| Granted | by the dialog; and by shell while in Settings, "Off" on return | in Settings, "Off" on return, then on |
| Bluetooth off, then the screen's action | "Turned on, but not running." and "Bluetooth is off."; running after Allow | same |
| Bluetooth off and on (shell, not the quick settings tile) | stopped line and "Start again" | same |
| Pair, countdown, cancel | pass | pass |
| Expiry after 300 s | "The code expired. Start again for a new one." | same |
| Screenshot while the code shows | app area black | app area black (by file size) |
| Notification tap from another app, and with the app closed; Back | opens Connections; Back reaches Home | same |
| Stop from the notification | "Off", preference cleared | same |
| Each of the three policies after a force stop | kept | kept |
| Enabled preference kept over the reinstall | not applicable (was off) | stopped line and "Start again" |
| 320 dp, font scale 2.0 | text wraps, every control reachable by scrolling | not run |

Not captured from a phone: unreadable trust (it would need damaged data; `ConnectionsScreenTest` and
`ConnectionsPairingRemovalTest` cover it).

Both phones were left as found: sharing off on the 6T, on (service stopped) on the NE2215, delivery policy
"Phone unlocked", display size and font scale reset. The NE2215's existing pairing was not touched by these checks.

## With a computer

NE2215 and Windows 11 with Chrome 159 in a throwaway profile; the extension and the native host from the
branch base `d79d4442` (this branch changes neither). Pairing on the computer is the extension's debug panel.

Between the phone checks and these, another task's device run used the NE2215. At the start of the computer
checks sharing was off and no device was paired: that run's scenarios removed the pairing and it turned
sharing off.

| Check | Result |
| --- | --- |
| Pair with the code shown on the phone | "Paired. Check that the other device shows …"; Chrome shows the same fingerprint |
| Connect from Chrome | the device moves to "Connected"; the notification reads "1 device connected" |
| Disconnect from Chrome | the device moves back to "Not connected"; the notification reads "No devices connected" |
| Device details | type, status, fingerprint, paired and last connected times |
| Remove while connected | the dialog says the other device is asked too; "Pairing removed on both devices."; Chrome drops the phone |
| Remove while not connected | "Removed from this phone. The other device may still list this phone until you remove it there."; Chrome: "Could not authenticate — re-pair required." |
| Remove with sharing off | same notice and same failed reconnect after sharing is on again |

Screenshots: `paired.png`, `connected.png`, `device-details.png`, `remove-dialog.png`, `removed.png`,
`removed-not-connected.png`, `removed-sharing-off.png`, `disconnected.png`.

The 22 instrumented tests of the `connections` package passed on the OnePlus 6T.

Seen and not changed: the "Paired" result stays on screen after that device is removed, until the screen is left.

Afterwards the test registration, host and profile on the computer were deleted, and sharing was turned off
on the NE2215, as these checks found it.

## Not yet run

- **TalkBack by ear.** The semantics are asserted by `ConnectionsScreenTest`; nobody has listened.
