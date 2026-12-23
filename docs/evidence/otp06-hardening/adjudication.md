<!-- Adjudication of the runs on the final code, as returned by a reviewer who did not run them. Added afterwards, not by the reviewer: the gap of observation 1 is owned by issue #208. -->

# Adjudication 2: OTP-06 hardening, runs on the final code (`8567015a`)

I did not run the cases. I read the captures, test code, D7, D8 and the specs. This version replaces my earlier one, after the evidence folder changed. "Host" times are UTC. The peripheral's local time is UTC+7.

## 1. Integrity

- **Checksums:** all 198 entries in `SHA256SUMS` are OK. The only unlisted files are `SHA256SUMS` and `adjudication-1.md`.
- **What changed:** by modification time, only `p1-bluetooth-off/attempt-4/`, `cleanup/final-state.txt`, `manifest.json`, `adjudication-1.md` and `SHA256SUMS`.
- **Identifiers:** I found no Bluetooth address (shown as `<addr>`), phone serial, account, e-mail or device name. The names quoted in `adjudication-1.md` are now `<name>`, and its header says so. Phone model numbers remain in the manifest on purpose.
- **Builds:**
  - The central app and test APK in the build output folder match the manifest hashes. That app has the stated signing certificate, version and `BLUETOOTH_SCAN neverForLocation`.
  - The peripheral APK is no longer there, so I could not check its hash.
  - The peripheral's last install was at 04:10:06 local (about 21:09:19 host). That is after the final commit (21:05:52) and before the first final run (21:11:30), so one install served all final runs.
- **Clocks:** the manifest now gives the peripheral +47.1 s for the final runs. Logged actions against phone events independently give about +47.3 to +48.0 s, which agrees within the 1.6 s round trip.

## 2. Verdicts

### Receiver broadcast (`attempt-2`): ACCEPTED WITH LIMITS
- `instrumentation-peripheral.txt`: status code 0 (a real pass, not a skip), `OK (1 test)`, 0.929 s. The test waits for the final `STATE_OFF`. `actions.log` shows the adapter on afterwards.
- Dumps in `on-air-1` show Bluetooth sockets reopening at 04:12:20.7 local, inside the logged test window.
- **Limits:** one phone and one Android 15 build. It uses a test receiver with the same flag; P1 covers the service's own receiver.

### P1 Bluetooth off while connected (`attempt-3`, `attempt-4`, `on-air-1`): ACCEPTED WITH LIMITS

| Expectation | Attempt 3 (scan-always on, as found) | Attempt 4 (scan-always off) |
|---|---|---|
| Exchange before off | met: MTU 517, statuses 0 | met: same |
| `BluetoothOff` | met, about 1.4 s after the logged command | met, about 1.2 s after |
| Service gone, app process alive | met (pid 11406) | met (pid 12801) |
| Adapter after off | `BLE_ON` | `OFF` |
| No own advertisement or GATT service left | met: stopped 04:15:46, server map 0 | follows from `OFF`; the dump has no maps |
| **Central sees the disconnect** | **not met: `FAIL`, none before its 180 s deadline** | met: `PASS`, status 19, about 2 s after `BluetoothOff` |
| After enable: `Advertising` and a new exchange | met | met |

**On-air check** (scan-always on), for "No advertisement outlives the service":
- **Before off:** the scan found the service (RSSI -50; `FAIL` is the intended control result).
- **While off:** `PASS`, 10.0 s, no result or error. Dumps show `BLE_ON`, no ongoing advertisement, no service, and the app process alive (pid 11117). The own advertisement stopped at 04:13:19.
- **After enable:** `PASS`, 10.0 s, no own advertisement or service.

**Why the verdict changed:** attempt 4 meets every element of the D7 row on the final code, and the manifest now states the miss in attempt 3.

**Limits:**
- **The disconnect holds only with scan-always off,** which is not how the phone was found. Do not cite P1 as "Bluetooth off always disconnects the central".
- Both `after-enable/lifecycle-central.json` files say `FAIL`, but only because no disconnect followed the later Stop. The exchange is present in both.
- The central instrumentation says `OK` even when its JSON says `FAIL`. Use the JSON status.
- One run per setting. The on-air check had no client connected, and its scan started about 25 s after the disable command. The dump's stop time covers that gap.

### P2 permission loss (`attempt-2`): ACCEPTED WITH LIMITS
- **Revoke:** exit 0, `BLUETOOTH_CONNECT: granted=false`. Pid 11971 was killed ("permissions revoked") and the advertisement stopped at 04:25:00.
- **After:** Android restarted the process (pid 12108). Both dumps show no service, own advertisement or own GATT service. The card asks for the Nearby devices permission.
- **Recovery:** after the grant and a tap, the service is in the foreground, an advertisement started at 04:26:27, and the card says "Available over Bluetooth".
- **Limits:** no central, scan or connected client. It used `pm`, not Settings. The grant's exit code is not recorded, but the permission dump shows its effect.

### P3 stop while starting (`attempt-2`): ACCEPTED WITH LIMITS
- `lifecycle-stopstart.json`: `PASS`; 20 pairs gave 20 `Starting`/`Disabled` transitions, then settled. The final start reached `Advertising` in about 0.15 s.
- **Settled scan:** `PASS`, 10.0 s, no result or error, inside the settled period. Both control scans found the service (RSSI -50).
- **Settled dump:** no service, own GATT service or own ongoing advertisement.
- **Limits:**
  - Late advertising success is **not** exercised. No pair reached `Advertising`, and the advertising history has no entry from the pairs. The manifest correctly lists it as unit tests only.
  - One run, no client connected.

### P4 restoration (`attempt-2`): ACCEPTED WITH LIMITS
- **Kill:** pid 12358 died at 04:28:14.336 after Home was pressed. A restart was scheduled in 10 s.
- **Restart:** pid 12494 started at 04:28:24.416 "for service". The service is in the foreground with `restartCount=1`, its GATT service is registered, and an advertisement started at 04:28:25. The first dump shows this about 7 s later; the card was read after that.
- **Cleanup:** no service, own advertisement or own GATT service.
- **Limits:** `kill -9` only, on a LineageOS userdebug build. No low-memory kill, force stop or reboot, and no central connected after the restart.

## 3. Manifest statements against the captures

**Corrections checked and sound:** the clock offsets per set, the attempt 3 entry, the wording for the `5ce53c3f` diagnostic, the softer build identity note, and the new `not_covered` entry on the missing disconnect.

**Advertisement diagnostics:** the main claims hold.

| Folder | GATT server close against `onBluetoothOff` | Own advertisement in the dump |
|---|---|---|
| `before-fix-d7abb4e3` | 57 ms before | ongoing, about 37 s after the close |
| `partial-fix-advertiser-kept-only` | 54 ms before | ongoing, about 37 s after the close |
| `fix-at-5ce53c3f` | 14 ms after | none ongoing; stopped 03:51:58 |

They do not show the published `BluetoothOff` state, the adapter state, whether the process was alive, which code ran, or anything on air. `on-air-1` supplies the on-air result, for the final code only.

**Cleanup:** `cleanup/final-state.txt` supports Bluetooth on, scan-always 1 and no sharing service on both phones.
- The central's last install (04:44:34 local) is after the last run, which fits the stated replacement.
- `BLUETOOTH_SCAN` is not in its list, but the file does not say how that list was filtered. It has no APK hash or capture time.

**Still without a capture (minor):**
- **Reboot:** the captures confirm it (uptime restarted, boot at about 20:19:30 host). The reason `reboot,shell`, and that no command of these runs issued it, are the operator's statements. Add them to `not_captured_as_raw_files`.
- **Diagnostics clock:** the offsets do not say which applies. By local time, the first two ran before the reboot and the third after it.
- **Build identity:** the link from APK to commit rests on the operator, as the manifest now says.

I found no remaining manifest statement that the captures contradict.

## 4. Observations to follow up

1. **The link outlives the service on the final code** unless the radio itself goes off.
   - **Bluetooth off, scan-always on (attempt 3):** the peripheral logs the link connected at 04:15:26.5 and disconnected at 04:18:28.835, reason 19 (ended by the remote side). That is 162.5 s after `BluetoothOff` and about 7.6 s after the peripheral test ended. It coincides with the central closing its test.
   - **Normal Stop (`after-enable` of attempts 3 and 4):** the central recorded no disconnect for about 165 s after `Disabled`, until its deadline. In attempt 4 scan-always was still off, so that setting does not explain it. The peripheral dumps have no connection log, so this is the central's side only.
   - The same pattern appears on the earlier build, so D8 did not change it.
   - **Not shown:** the cause, whether data could still pass, whether another app or the system held the link, or how another central behaves. The own GATT service was gone from the peripheral's map in these runs.
   - `docs/otp-06-transport.md` line 19 says that Disable closes all links. These captures do not support that at radio level.
   - The manifest records the gap but names no owner.
2. **Stale card text.**
   - `on-air-1/after-enable-card.txt` still says "Turn on Bluetooth" with the adapter `ON`.
   - P2 `regranted-card.txt` still asks for the permission after the grant.
   - Start worked afterwards in P2; in `on-air-1` it was not tried. The captures do not show whether reopening the screen refreshes the text.
3. **Snapshot times:** the dumps have no capture time of their own. Their order comes from file names, pids and advertising times.

**Overall:** every final-code case is accepted within its limits. The final code meets the D8 goal in these runs: no advertisement or service remained after Bluetooth went off with scanning left on. The evidence does not support a general claim that stopping sharing, or switching Bluetooth off, ends the central's connection. Observation 1 needs a fix or a named owner before #120 closes.
