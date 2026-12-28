# OTP-20 Gate C runbook

How the physical rows of `docs/gate-c/matrix.json` are run, recorded and restored. A run changes no
status by itself: the rows are set from the raw records, and an agent or person that ran no case
adjudicates them. Only the release owner decides Gate C.

## What the runs do not show

A secure lock (PIN, pattern or biometrics), a restart of a phone or computer, battery operation (the
phones stay on USB power) and a signed or installed release. Gate B's matrix is separate and still open.

## Rules for every run

- **One commit.** Every run names the frozen commit. Record its hash, the APK, extension and host
  hashes and versions in `docs/evidence/gate-c/<commit>/manifest.json`.
- **Owner input.** What the run needs from the owner is in [docs/device-runs.md](device-runs.md): read it
  while planning and ask for all missing items at once.
- **Shared devices.** Ask every thread that uses the phones or computers before you take them, hold a
  lease for the runs, and never stop the emulator or end a session that another thread uses.
- **No data loss beyond the pairing data of the debug apps.** Never uninstall, never clear app data,
  never reboot, never run `adb kill-server`, `start-server` or `tcpip`, never make or replace a
  signing key. Before `adb install -r`, compare the signing fingerprint of the new APK with the
  installed one.
- **macOS.** Build and launch the test app as `.agents/rules/native-bridge-test-app-tcc.md` says, and
  check its designated requirement before each session. Never reset a Bluetooth grant.
- **Privacy.** No record that goes into the repository holds a code, a key, an installation id, a raw
  handle, a Bluetooth address, a phone label, an account name or a serial number. Raw logs stay
  outside the repository until they are reduced and scanned.

## Before the first run

Record what must be put back: app versions, permission grants, notification listener access, the
`RECEIVE_SENSITIVE_NOTIFICATIONS` app-op, screen settings, the selected backup transport, Bluetooth
state and the native host registration of the test profiles.

Start the raw records outside the repository:

```bash
RAW=$HOME/gate-c-raw/<commit>
mkdir -p "$RAW"
```

Keep `$RAW/secrets.json`, a JSON list of every code, merchant and pairing code that the runs use. It
never leaves this folder.

```bash
APP=me.nagaev.veles.otp23          # the fixture build that the phones already have
D=$APP/me.nagaev.veles.debugprobe.DeliveryDebugReceiver
adb -s <phone> logcat -c && adb -s <phone> logcat -v threadtime > "$RAW/phone.log" &
```

Read the phone's clock against the computer's before and after each run and record both offsets.

## P.locked-default-policy (NE2215)

Preparation: default policy `Unlocked only` and not changed; swipe lock; USB power; sharing on; the
connector page paired and connected. Note that the lock is a swipe lock.

1. Minute 0: lock the phone (`adb shell input keyevent KEYCODE_SLEEP`). Read the clock offset.
2. Every minute, and at least every 90 s:
   `adb shell am broadcast -n $D -a me.nagaev.veles.debug.DELIVERY_TIMES`. The line shows that the
   phone stayed locked.
3. Minute 20: post the bank notification with `adb shell cmd notification post`.
4. While locked: the page reconnects and pulls. Expected: the protected phone-state answer, no
   event, no push.
5. Before minute 28: unlock (`KEYCODE_WAKEUP`, then swipe), pull, and see the code on the page. Post
   nothing else.
6. After minute 30: `DELIVERY_TIMES` lists no event, the page no longer shows the code and a new
   pull returns nothing.

Write `run.json` with the times in phone monotonic milliseconds: `start`, `states` (`at`,
`unlocked`), `event` (`received`, `expires`), `pulls` (`at`, `result`: `blocked`, `event` or
`empty`), `pushes` (`at`), `unlock`, `retrieved` and `gone` (`phone`, `page`). Then:

```bash
python3 -I docs/checks/gate_c_timing.py "$RAW/run.json"
```

A short run of a debug build (`locked-default-policy-short`) is judged with `--event-at <seconds> --lifetime <seconds>`
added. Its record is not one of this gate: the check without the two options refuses it.

A failed run is kept as `FAIL` and explained before it is repeated.

## Phone lifecycle rows (NE2215 or OnePlus 6T)

For each row: start with a paired and connected session, record the session id prefix, do the action,
and check that keys and session end, that the bank's notification and the local code stay, that
recovery is as `docs/otp-19-multi-peer.md` says and that the next session has a new id.

| Row | Action |
|---|---|
| `permission-revoked-in-session` | `adb shell pm revoke $APP android.permission.BLUETOOTH_CONNECT`; grant it again after |
| `process-ended-in-session` | `adb shell am crash $APP` or `adb shell am kill $APP` |
| `force-stop` | `adb shell am force-stop $APP`; Android cancels the app's notifications, so the local code does not stay |
| `task-removed` | Remove the app's task from Recents |
| `bluetooth-off-in-pull`, `bluetooth-off-in-push` | `adb shell cmd bluetooth_manager disable` while the record is in flight, then `enable` |
| `stop-during-start` | Turn sharing on and off again before it says that it is available |
| `restoration` | `run-as $APP kill -9 <pid>` with the app in the background |
| `ninth-client` | `MultiPeerDebugReceiver -a me.nagaev.veles.debug.OCCUPY_SLOTS --es slots 8`, connect, set `0` after |
| `revoked-peer` | Revoke the computer on the pairing debug screen, then connect from it |

### key-loss and damaged-trust-store

Key loss: `adb shell am broadcast -n $D -a me.nagaev.veles.debug.DROP_IDENTITY_KEY`. Expected answer:
`identity key dropped`.

Damaged store: stop the app (`am force-stop`), then with `run-as` overwrite the trust database in the
no-backup folder and delete its `-wal` and `-shm` files, since the log could repair it.

In both, check that the app reports the trust data as unusable before the case is judged, and that no
new identity appears by itself. Then delete the debug app's pairing data and pair again.

### Local notification

`notifications-blocked`: block the notifications of the app, post a bank notification and see that it
is not removed. `local-otp-with-sharing-failed`: make sharing fail (for example with the permission
revoked), post a bank notification and see the local code.

## Computer rows (Windows and macOS)

Run these rows with the device matrix and its committed cases
(`web-extension/test/device-matrix/README.md`), after `docs/device-runs.md`. Each case names in `from`
what it replaces; a row without a case is done by hand. The case files of earlier runs stay in
`docs/evidence/otp07-follow-up/cases/`.

```bash
cd web-extension && npm run build
npm run device-matrix -- test/device-matrix/cases/<case>.json "$RAW/<row>" --computer <windows|macos> --rehearse
npm run device-matrix -- test/device-matrix/cases/<case>.json "$RAW/<row>" --computer <windows|macos>
```

| Row | Action |
|---|---|
| `service-held` (Windows) | Hold the phone's service with another program, connect, release it |
| `worker-restarted` | `stopWorkers`, then click the toolbar button |
| `stale-address` | `setHint` with a made-up address while no page is open |
| `ambiguous-address` (Windows) | Two phones that match the remembered address |
| `bridge-removed` | Remove the host registration of the test profile while connected, then restore it |
| `bridge-replaced` | Replace the registered host with a second build of the frozen commit while connected |
| `connect-to-absent-phone` | Turn sharing off on the phone after it was found. Never switch the phone off. After about 20 s the page shows the bridge's error; a second phone stays connected |
| `damaged-trust-store` | Overwrite the stored trust record with a script in the extension's page over the debugging connection of the test profile, read it back, reload the page |
| `no-expired-code-after-restart` | Let a code expire, restart the bridge and the browser, and see no expired code |

The radio of the Mac is switched as `docs/evidence/otp-257-radio-off/README.md` describes.

## Regression pass (Windows and macOS)

One pass per computer with two phones: pair, pull, push, manual copy, automatic copy, a copy that
fails visibly, disconnect, reconnect, Bluetooth off and on (also during a search and during a pull or
push), end of page, of browser and of bridge, removal, and two phones with one failing. These cover
the rows that the matrix marks `REUSED`. A step that fails makes the covered row `FAIL` or `NOT RUN`.

`P.two-computers-one-fails`: both computers connected to one phone; end one link and use the other.

## Backup (OnePlus 6T)

```bash
adb shell bmgr list transports            # note the selected one
adb shell bmgr transport com.android.localtransport/.LocalTransport
adb shell bmgr backupnow $APP
adb root                                   # userdebug build; read the archive of the local transport
```

Check that the archive holds no typed test text, raw-log setting or sharing switch. If the archive
cannot be read: write markers into the three settings, back up, delete only the debug app's settings,
restore, and show that the markers did not come back while a bank pattern did. Select the former
transport again after the run.

## Leak scan

Captures: the phone log, the app's data folder (`adb exec-out run-as $APP tar c .`), the bridge's
error output, the page and worker consoles, and the test profile's storage with its sync folder.

```bash
python3 -I docs/checks/leak_scan.py "$RAW/secrets.json" "$RAW/<capture>" ...
```

A hit is a defect, and that capture is not published.

## After the runs

Restore the recorded state and check it, tell the threads that wait for a device, and end the device
session only when no other thread uses it. Reduce the raw records to what the rows need, write
`SHA256SUMS`, set the rows and run `python3 docs/checks/check_gate_c_matrix.py`.
