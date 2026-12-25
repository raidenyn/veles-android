# Device run

Run on 2026-12-25 with commit `9bce135`, debug builds with the fixture signing script
(package `me.nagaev.veles.otp23`). Devices: OnePlus NE2215 and OnePlus 6T, both Android 15;
Windows PC with Chrome for Testing, the extension built from this commit and the native
host built from this commit. The release build was not run on a device.

## Screens (NE2215)

| Scenario | Result |
| --- | --- |
| Sensitive-notifications card: open the other options, press "Check now" | Progress row, then the same options still open, with "Couldn't verify" (notification access was off) |
| Enable (pair as companion): dismiss, then accept | Dismiss returns to the card; accept creates the association, then "Finishing setup" and, with access still off, the "taking longer" fallback |
| Home, Templates and Test tabs; send the sample from Test | Opened; the sample was intercepted (with access on) |
| Template add, edit, export, delete, import; then a notification with a new code | All worked; Veles posted the parsed code and amount |
| Sharing switched on without the Nearby devices permission | System permission prompt; after Allow, "On. Paired devices nearby can connect." |
| Debug pairing screen: closed, window open, cancelled, reset dialog, dialog dismissed | Texts, order and bounds as on the merge base `af73de2`; only the width of the random pairing code differs |

## Sharing with Chrome

Pairing from the Connections screen: same fingerprint on both sides. A code arrived while
connected; "Refresh codes" returned it; after the connector tab was closed and reopened it
connected by itself and a new code arrived; a code arrived after five idle minutes. After
"Revoke peer" on the phone's debug screen, a new code did not arrive (Chrome still showed
"Connected" 15 seconds later).

## Radio tests (6T server, NE2215 central)

The central build added, without a commit, a 15 second wait after
`positive_phase_complete` and a `BLUETOOTH_SCAN` (`neverForLocation`) manifest entry.

- `holdObservedPeripheral` with the injected duplicate "connected":
  - Attempt 1 **failed**. The central's second CCCD write (after the MTU change) returned
    GATT status 4, so it left before the injection, and the injection then failed on the
    server. This branch changes neither the app's GATT server nor the central's test
    (`cccdBeforeMtuIsRejectedOnRealRadio`). It does restructure the server-side fixture of
    `holdObservedPeripheral`, which passed on attempt 2.
  - Attempt 2 passed on both phones: status `CAPTURED`, 1 record, 1 injection, nonce
    acknowledged.
- `holdSyntheticPeripheralForWindowsCentral`: passed with the same central; one unsolicited
  push, transport evidence `final: true`.

## Logs and restore

No crash or ANR of a Veles package on either phone. The one `SecurityException` on NE2215
came from the AndroidX test library's receiver registration.

Restored on NE2215: notification access, companion association (and with it the app-op),
sharing off, screen setting, test template, exported file and test files; the normal
fixture build is installed. The test package stays installed (nothing is uninstalled).
The Windows registry keys, scheduled task, profile and build folder of this run are removed.

## Instrumented tests

The emulator (Pixel_10_Pro, Android 17, 16 KB pages) had the debug app from another signer;
the owner chose to uninstall it.

- Pairing vectors, `rust/scripts/test-jni-conformance.sh` with `VELES_RUN_EXPIRY=false`, on the
  emulator: `OK (6 tests)`.
- The five screen test classes on the emulator: **failed** with 151 error entries, from
  espresso (`InputManager.getInstance`) and MockK (`libmockkjvmtiagent.so` not aligned for
  16 KB pages). A build of the merge base `af73de2` failed in the same tests, so these are not
  from the split.
- The same five classes on the NE2215 (Android 15), fixture-signed build: `OK (49 tests)`.
