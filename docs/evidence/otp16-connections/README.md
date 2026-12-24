# OTP-16 device run — 2026-12-24

The Connections screen on two phones. **The computer half of the run is not done**: see "Not yet run".

## Under test

| Item | Value |
| --- | --- |
| Branch | `feat/98-otp-16-add-android-desktop-sharing-and-c` |
| Commit under test | `8bdb6184` |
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
`ConnectionsPairingRemovalTest` cover it), device details and the removal dialog (need a pairing).

Both phones were left as found: sharing off on the 6T, on (service stopped) on the NE2215, delivery policy
"Phone unlocked", display size and font scale reset. The NE2215's existing pairing was not touched.

## Not yet run

- **A computer:** pairing with the code, comparing fingerprints, connect and disconnect in the list and the
  notification count, removal while connected, not connected and with sharing off, and the failed
  reconnect. The Mac was asleep, and the PC's test Chrome and native host were in use by another run.
- **TalkBack by ear.** The semantics are asserted by `ConnectionsScreenTest`; nobody has listened.
