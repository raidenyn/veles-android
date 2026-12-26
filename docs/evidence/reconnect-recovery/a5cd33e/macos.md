# macOS runs of #241

2026-12-26 (UTC), one phone (OnePlus A6013). Page texts and actions with times are in [macos.log](macos.log).
Setup and versions are in [manifest.json](manifest.json).

| Step | Action | Result |
| --- | --- | --- |
| 6 | The phone's sharing off and on | Pass. "Connected" without a click 56 s after sharing was on (one run; Windows took about 25 s). |
| 6 | Force-stop the app and open it | Pass, with one step on the phone, after "Start again", which was tapped while the automatic attempts still ran, the page was "Connected" 23 s later without a click on the computer. |

## Bluetooth permission

The host ran from the signed test bundle `VelesOtpDebug.app`, started by Chrome through its Native Messaging manifest. Its
designated requirement equals the recorded baseline. The `tccd` log of the run has three
`kTCCServiceBluetoothAlways` requests for `me.nagaev.veles.debug`, each "Allowed (User Consent)", with no prompt and no
grant write: the stored grant was reused. The three request lines are in [macos-tccd.log](macos-tccd.log); the designated
requirement was compared by hand with `codesign -d -r-`.

`codesign` over SSH failed with `errSecInternalComponent`, so the bundle was signed from the logged-in session.

## Restored

The test pairing is removed on the phone, the test Chrome is closed and the test folder on the Mac is removed.
