<!-- First adjudication, of the runs at d7abb4e3 (attempts 1, and P1 attempts 1 and 2). The text is as returned, with two quoted device names replaced by <name>. -->

# Adjudication: OTP-06 hardening, two-phone lifecycle evidence

I did not run the cases. I read the raw captures, the test code, the D7 table and the specs. "Host" times are UTC. Peripheral local times (02:xx) are host time + 7 h + 17.3 s. Each clock offset was measured with a round trip of about 1.6 s, so comparisons between devices are good to roughly ±1 s per phone.

## 1. Integrity

- **Checksums:** all 82 entries in `SHA256SUMS` are OK. The only unlisted file in the folder is `SHA256SUMS` itself.
- **Raw captures outside the folder:** three untracked files in the repository root, `20`, `control,` and `control`, contain the instrumentation output of the P3 scans.
  - By content and modification time they are the settled scan (OK, 10.8 s), the control before and the control after. Both controls fail with "A peripheral was advertising", as intended.
  - They are neither in the evidence folder nor in `SHA256SUMS`. They look like a file-naming slip. Move them into the P3 folder and regenerate the catalog.
- **Identifiers:** I found no Bluetooth address (shown as `<addr>`), phone serial, e-mail address or account name.
  - `p1-bluetooth-off/attempt-1/after-off-peripheral-bluetooth.txt` does contain two Bluetooth device names, <name> (a bonded device) and <name>. Neither names a person.

## 2. Verdicts

### Receiver broadcast: ACCEPTED WITH LIMITS
- `instrumentation-peripheral.txt`: `OK (1 test)`, 0.868 s. `adapter-after.txt`: enabled, ON.
- This output format may not distinguish a skipped test from a pass, and the test has skip conditions. Separate support comes from the P1 attempt 1 `after-off` dump, which shows the Bluetooth services stopping and restarting at 02:19:21.5–22.6, before P1 started.
- **Limits:**
  - There is no `actions.log`, timestamp or shell return text, so matching that toggle to this test is an inference.
  - It covers one phone, one Android 15 build and a test receiver with the same flag. P1 covers the real service's receiver.

### P1 Bluetooth off while connected: ACCEPTED WITH LIMITS (attempt 2 only; attempt 1 did not meet the expected result)

| Check | Attempt 1 (`ble_scan_always_enabled=1`, as found) | Attempt 2 (set to 0) |
|---|---|---|
| Exchange before off | yes, 8-byte notification, MTU 517 | yes, same |
| `BluetoothOff` published | yes, about 1.2 s after the logged command | yes, about 0.6 s after |
| Service gone | `service_running: false`; nothing in `dumpsys` | same |
| Adapter after off | `BLE_ON` | `OFF` |
| Central sees the disconnect | **no**, none before its 180 s deadline (`FAIL`) | yes, status 19, about 2.2 s after `BluetoothOff` (`PASS`) |
| After enable: `Advertising` and exchange | yes | yes |

- Both `after-enable` central files say `FAIL` only because no disconnect followed the later Stop. The exchange that D7 asks for is present in both.
- **Limits:**
  - The disconnect is shown only with Bluetooth scanning turned off, which is not how the phone was found. Do not cite P1 as "Bluetooth off always disconnects the central".
  - Attempt 1 also shows an advertisement that outlived the service (section 4).
  - The central instrumentation says `OK (1 test)` even when its JSON says `FAIL`, because the test does not assert the disconnect. Use the JSON status.

### P2 permission loss: ACCEPTED WITH LIMITS
- **Before:** both permissions granted, service in the foreground, own advertisement ongoing (pid 4422).
- **Revoke:** `BLUETOOTH_CONNECT: granted=false`. ActivityManager killed pid 4422 at 02:36:27.830 ("permissions revoked"), and the advertisement's stop time is 02:36:27.
- **After:** Android restarted the process for the service at 02:36:37.905 (pid 4855). Both later dumps show no service, no own advertisement and no own GATT service.
- **Card:** "Nearby devices permission is required".
- **Recovery:** after the grant and a tap, the service is in the foreground, an advertisement started at 02:38:04, and the card says "Available over Bluetooth".
- **Limits:**
  - No central took part, so there is no over-the-air scan, connected client or exchange.
  - Revoke and grant used `pm`, not Settings or the permission dialog. Their command output was not recorded.

### P3 stop while starting: ACCEPTED WITH LIMITS
- `lifecycle-stopstart.json`: `PASS`; 20 pairs sent; 20 `Starting`/`Disabled` transitions; settled; then a final start reached `Advertising` in about 0.15 s.
- **Settled scan:** `PASS`, 10.01 s, no result and no error. It lies fully inside the settled period. Both control scans found the service (RSSI -51), so the scanner worked.
- **Settled dump:** no service, no own GATT service, no own ongoing advertisement.
- **Limits:**
  - **The late-advertising-success path (M5) is not shown.** No pair reached `Advertising`, and the peripheral's advertising history has no entry from the 20 pairs. The stops seem to have landed before an advertisement was recorded as started. The M5 fix therefore rests on unit tests.
  - One run, one phone pair, no client connected.

### P4 restoration: ACCEPTED WITH LIMITS
- **Kill:** app in the background, service in the foreground (pid 5430). ActivityManager logged the death at 02:39:40.187 and scheduled a restart in 10 s.
- **Restart:** new process 5681 at 02:39:50.246 "for service". The service is in the foreground with `restartCount=1`, and a new advertisement started at 02:39:51.
- The first dump after the kill, about 7 s into that advertisement, already shows it. The app-open dump and card were captured later.
- **Cleanup:** after Stop, no service and no own advertisement.
- **Limits:**
  - It shows recovery from `kill -9` only, not from a low-memory kill, force stop, reboot or app update.
  - No central connected after the restart, so a working exchange is not shown.
  - It is one run on a LineageOS userdebug build. Other vendors may restart services differently.

## 3. Manifest statements the raw captures do not support

- **Build identity:** nothing in the folder ties the APKs to commit `d7abb4e3`, and the version name is "unknown".
  - The central app and test hashes match the APKs now in the build output folder. The peripheral app APK is no longer there, so I could not check its hash.
  - I did not verify the signing certificate.
- **"actions.log in each attempt folder":** false for `receiver-broadcast/attempt-1`.
- **"return values of shell commands are in actions.log":** true only for the Bluetooth commands in P1. `pm revoke`, `pm grant`, `settings` and `kill` have no recorded result.
- **"instrumentation results are in instrumentation-*.txt":** the three P3 scan outputs are missing (section 1).
- **No raw capture for:**
  - the clock-offset measurements, phone models and builds;
  - the found state and the stalled first install;
  - on the central, the final Bluetooth state and the replacement of its build.
- **Incomplete P1 attempt 1 entry:** it reports the missing disconnect but not the advertisement that stayed registered.
- **Unlogged step:** the P2 advertisement ended at 02:38:41, and P4 began with the service not running under a new process. No log says what was done in between.

## 4. Observations to follow up

1. **The link to the central survived when sharing stopped.** This happened in three of three runs where Bluetooth stayed on or in `BLE_ON`.
   - **Normal Stop (both `after-enable` runs):** the central recorded no disconnect for about 157 s and 159 s after `Disabled`, until its own deadline.
   - **Bluetooth off, attempt 1:** the central recorded none for about 158 s. The peripheral's own log agrees: connected at 02:20:19, disconnected at 02:23:21.67 with reason 0x13 (ended by the remote side), when the central test closed. That was about 7 s after the peripheral test ended.
   - **Not shown:** the cause, whether any data could still pass, or what a central other than this test would see. For the two normal stops, the peripheral dumps were taken after the central had finished and contain no connection log, so only the central's side is recorded.
   - `SharingGattServer.close()` does request a disconnect for each device, so the request either did not take effect or did not end the radio link.

2. **An advertisement outlived `BluetoothOff` in attempt 1.** This is separate from the link and more serious for the spec.
   - `BluetoothOff` was published at about 02:20:42, but the peripheral records the app's advertisement as stopped only at 02:23:14.740, about 152 s later, when the peripheral test ended.
   - **Not shown:** whether it was on the air, because nobody scanned in that window. The `after-off` dump was taken after the process had ended, so it cannot show that the GATT server closed promptly.
   - The code ignores a missing advertiser or an adapter-state error when it stops advertising, which could explain this. That is a hypothesis, not a finding.
   - **Suggested check:** repeat with `ble_scan_always_enabled=1`, scan from the central during `BLE_ON`, and dump the peripheral before its process ends.

3. **Stale permission text.** After the grant, `regranted-card.txt` still says the permission is required, although `regranted-permissions.txt` shows it granted. Enable transport then worked. The captures do not show whether reopening the app refreshes the text.

4. **Not covered here:** stale callbacks across server generations (unit tests only) and ninth-client or load behaviour (#102). The manifest states both correctly.

**Overall:** the evidence supports the scoped D7 cases with the limits above. It does not support a general claim that stopping sharing, or switching Bluetooth off, ends the central's connection. Items 1 and 2 need an owner before #120 closes.
