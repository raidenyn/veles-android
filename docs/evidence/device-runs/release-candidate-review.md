# The release candidate review on devices

Device runs of the change `pass-release-candidate-review`, made on 2026-12-29 and 2026-12-30 with both phones and both computers. The builds are from commit `dbc960e75b53d619357961c4ca054dd9d595cf63` unless a row says otherwise. The later commits used here, up to `2645f18fbfb1df4fdd358ec834773abbbc809dfa`, change tests and documents only.

## Systems

| Device | System |
| --- | --- |
| OnePlus 6T | Android 15 |
| OnePlus NE2215 | Android 15 |
| Windows computer | Windows 10.0.26300 |
| Mac (arm64) | macOS 26.5.2 |
| Test browser on both computers | Chrome for Testing 159.0.8154.112 |

The phones ran the fixture-signed debug app (SHA-256 of the APK `7b77fa0278d4fa5de659272b9eea35b800bcc8d067dfecd30145282cb34e536f`).

## Device cases

`npm run device-affected -- 73ea3878` chose the cases. The computers ran the development build of the extension and a host built from the same commit, set up by `npm run device-setup`. Each full run followed a rehearsal and took more than 5 minutes: 1815 seconds on Windows, about 32 minutes on macOS.

| Case | Windows | Seconds | macOS | Seconds |
| --- | --- | --- | --- | --- |
| `smoke` | clean | 31 | clean | 21 |
| `kill-host` | clean | 33 | clean | 33 |
| `delivery` | clean | 1 | clean | 1 |
| `radio-search` | clean | 68 | clean | 96 |
| `radio-search-panel` | clean | 77 | clean | 105 |
| `radio-links` | clean | 52 | clean | 81 |
| `radio-links-long` | clean | 232 | clean | 261 |
| `radio-pull` | clean | 32 | clean | 57 |
| `stop-app` | clean | 98 | clean | 98 |
| `pair-again` | clean | 31 | clean | 37 |
| `close-port` | clean | 104 | clean | 136 |
| `close-shutdown` | clean | 134 | clean | 165 |
| `close-tab` | clean | 134 | clean | 167 |
| `close-browser` | clean | 64 | clean | 95 |
| `close-host-killed` | clean | 106 | clean | 136 |
| `kill-open` | clean | 130 | clean | 142 |
| `kill-scheduled` | clean | 139 | clean | 162 |
| `ambiguous-address` | clean | 83 | not on macOS | |
| `service-held` | **not clean** | 141 | not on macOS | |

### `service-held` on Windows

Step 16 failed: `"Close" did not happen in 60 s`. A phone whose service was held accepted a manual connect about 60 seconds after the hold started. The case failed the same way when run again, and also with the app of the base commit `73ea3878` (extension and host of this change). The phone log shows that the phone ends the silent holder's session after about 30 seconds, when its handshake times out. That behaviour of the app is not changed here, and the change of the host in `winrt.rs` reports failures only. So the failure is not caused by this change. It stays open.

### Pairing on macOS

`npm run device-setup -- up --computer macos` did not pair the second phone, twice. The pair step connects the first device that its search finds. While a second phone is sharing, that can be the other phone: the one already paired and not yet connected again, or the one whose code was not read. Each phone was then paired while it alone was sharing, by a temporary case file that was not committed. The page code that lists the found devices is the same as in the base commit.

## Debug installers

Built with `./gradlew bridgeInstallerDebug` in a throwaway clone on each computer. The only change in the clone was the fixture extension id, set to a probe extension.

| File | SHA-256 |
| --- | --- |
| Windows `setup.exe` | `ddb93e4e2c0208f72a2e83efc80cc77d9e750fdd941d1ca739e88de99a43a235` |
| Windows engine `carrier.exe` | `ca6c7f46a5a445ca7739e86448aadb5d42a14fc3ccc7facf7c2cc31ce5d01b72` |
| macOS disk image (from `2645f18f`) | `cdc8c7724a75cd718545de555b97644411d83e7120048996567aff1dee4581a8` |
| macOS engine (from `2645f18f`) | `27b0c8c865bedbc910599cd4761a0357445ccaa5180c6bfb073f28198dc8ad19` |

| Step, with the installer's own window or program | Windows | macOS |
| --- | --- | --- |
| install, then Chrome connects | pass | pass |
| delete the registration half: the registry value, or the manifest | `damaged`, `repair-package-required` | `damaged`, `repair-package-required` |
| repair, then Chrome connects | pass | pass |
| uninstall | nothing left | nothing left but the empty folder `Application Support/Veles` |

The first run on the Mac ended at install with "Veles could not confirm that it is idle". A helper process of another application ran from a program file that an update of that application had removed. The owner agreed to end it, and the run of 2026-12-30 passed. The run of 2026-12-25 met the same fault with the base code.

On the Mac, a `NativeMessagingHosts` folder that is a link was refused with `unsafe-path` and the text "A folder cannot be used", and the target of the link stayed empty. The home folder of this test was set by a change in a throwaway clone.

## Packaged production extension with the real host

`npm run package:release` made the ZIP (SHA-256 `d3e0384e49719b712edccc5cf9350c8932cca6fa59122fab699291dffdfbf502`). The unpacked folder was loaded in a new profile, with a host built for its id through `VELES_ALLOWED_ORIGINS` (SHA-256, Windows `489db54a530a960296c563fa24aaff0b4334b1a95718f9c4bb240b2c4431130a`, macOS `6942813e09888f569a41fa73499df1c5b07d0aaa69b5675210aeabb71b987a25`). One phone was paired through the normal pairing page.

On both computers: the pairing succeeds, the phone's row says "Connected", also after a reload of the page; the page names the bridge version and no update; with the computer's Bluetooth off the page asks to turn it on, and the phone connects again afterwards. The pairing was removed on the page and on the phone.

## Native tests

CI runs no Windows test with the feature `debug-fixture-trust`, so they ran on the Windows computer.

| Test | Result |
| --- | --- |
| Windows, `native_windows`, at `dbc960e7` | 14 of 17: a fault in a test helper of this change |
| Windows, `native_windows`, at `2645f18f`, after its fix | 17 of 17 |
| macOS, `native_macos` | 8 of 8 |
| macOS, Swift tests of the installer | 20 of 20 |

## Observed, not changed

- After the manifest is deleted, the Mac installer says "Repair needs the installer package" and names the original disk image, although its own Repair button then repairs.
- The window for `unsafe-path` says "use Repair" also when nothing is installed.

## Not shown

An update or a rollback to a second version with the installers. Delivery of a code to the packaged production extension. Signed or notarized packages.

## Put back

Both phones share as before and list the same number of computers. The earlier fixture installation of the Mac is back and identical, and the production installation did not change. The test setups, profiles, run folders and tunnels are removed.
