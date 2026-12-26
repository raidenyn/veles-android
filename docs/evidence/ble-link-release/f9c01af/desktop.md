# A computer as the central (#208)

One run on 2026-12-26 (UTC). Every row passed; the second reconnect needed the step of #241.
Times and page or screen texts are in [desktop.log](desktop.log).

## Setup

- Computer: Windows 11 Pro 26H2, build 26300.10251, Qualcomm FastConnect 7800.
- Chrome for Testing 159.0.8154.112 with a new profile and no account. Page buttons were clicked by script over the Chrome DevTools protocol.
- Extension: development channel, version name `0.1.0-73-g64c3aab`. Host: `veles-native-host/0.1.0`, API 1, SHA-256
  `a6a83b49302fe070449fd92a4fe4311a41b2035cab1c66061d690ac16e2ea3ef`. Both were built from `64c3aab`; their sources are the same
  at `f9c01af`.
- Phone: OnePlus A6013, Android 15, the peripheral app of [manifest.json](manifest.json). Taps were sent with adb.

## Rows

| Action | Result |
| --- | --- |
| Connect from Chrome | Chrome: "Connected". Phone: "Connected". |
| Sharing off on the phone | Chrome's row left "Connected" after 2.2 s with no click and read "Reconnecting…". |
| Sharing on, connect from Chrome | Connected again with no new pairing, after the phone was picked from the list. |
| Remove the phone in Chrome while connected | "No phone is paired yet." with no "may still list this computer" warning. The phone: "No paired devices yet." |
| Pair again, then remove the computer on the phone | The phone: "Pairing removed on both devices." Chrome no longer lists the phone. |

## The reconnect after sharing restarted

The page did not reconnect by itself, and "Reconnect" did not help: the row read "Searching…" and "Phone did not answer."
The phone advertised a new address after the restart, and [the phone's log](desktop-phone-log.txt) reports no connection
in that time. The finished pairing panel was then closed, "Reconnect" listed the phone, and a click on that entry
connected. The close of the panel is observed only: it is not a line of the log. This matches items 3 and 4 of #241.
There is no run of the same steps without this change.

## Not covered

macOS, another Windows adapter and another phone model.

## Restored

The test pairings were removed, sharing is off, the central phone has the app without `BLUETOOTH_SCAN`, the `lifecycle-*` files
are deleted, Bluetooth is on and `ble_scan_always_enabled` is 1 on both phones. On Windows the test Chrome is closed and the
host registration is removed.
