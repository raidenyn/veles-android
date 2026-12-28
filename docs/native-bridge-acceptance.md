# Native bridge: how the acceptance cases are run

This runbook runs the cases of [`acceptance/cases.json`](../native-bridge/host/acceptance/cases.json) against the production
Native Messaging host on a Windows PC and a Mac, each with two Android phones. The result of each case is recorded in
[`acceptance/matrix.json`](../native-bridge/host/acceptance/matrix.json); only the owner closes that matrix. All data is
synthetic.

## Rules that hold for every step

- **Phones:** never uninstall the app, clear its data or restart the adb server. A new build is installed with `adb install -r`
  and signed with the same fixture key, see [the Android build](android.md#build-inputs-and-signing-fixture).
- **Mac:** use only `VelesOtpDebug.app` built by `native-bridge/host/scripts/macos-test-bundle.sh`; never sign ad hoc, reset a
  permission or start a Bluetooth program from a terminal or SSH. A permission prompt is answered by a person.
- **Privacy:** the rig configuration, whole-computer logs and `stdout.bin` of the relay stay private.
- **Failed runs stay.** Each attempt has its own folder. No record is edited or removed.

## Folders

The anchor refuses any file in the checkout that is not part of the commit, so nothing is built or written there. Under the work
root (`C:\veles-acceptance` or `/Users/Shared/veles-acceptance`) each computer has:

| Folder | Content |
|---|---|
| `src` | A clone at the frozen commit. The driver runs only from here. |
| `build` | A second clone at the same commit, for all builds. |
| `bin` | The built bridge, relay, radio program and apps. |
| `runs` | Temporary folders and records. |

## Prepare the computers

1. Print the origin of the acceptance extension: `python -I src/native-bridge/host/scripts/lifecycle-driver.py --print-origin`.
   Build the bridge in `build` with that origin in `VELES_ALLOWED_ORIGINS`: `./gradlew bridgeHostBuild`.
2. Build the relay, as [its README](../native-bridge/host/acceptance/pipe-relay/README.md) says, and copy it to `bin`.
3. **Mac:** build the radio program (`clang -O2 -framework IOBluetooth -o radio acceptance/macos/radio.c`). In the logged-in
   session, run `macos-test-bundle.sh -b <bridge> -o <bin>` for the bridge's app and once more, with another output folder, for
   the radio program's app. Compare each app's designated requirement with the accepted one before its first run.
4. **Windows:** the write monitor runs in a second, elevated console, from a copy outside every clone:
   `python -I -B winaudit.py serve --exchange <folder> --image <bridge> --allow <runs folder>`. It saves the audit policy and
   the size of the Security log before it changes them. After a crash, `python -I -B winaudit.py restore --exchange <folder>` puts it back.
   `<bridge>` and `<runs folder>` must be written exactly as the driver gets them (`--host`, `--work-root`), or the run is
   refused. The Security log file keeps its enlarged size until someone clears the log.
5. Build the fixture app and its test app in `build/android` and install both on each phone with `adb install -r -g`.
6. Write the anchors from an original Git worktree at the frozen commit, outside every checkout:
   `lifecycle-driver.py --emit-anchor <new file> --repo <worktree> --binary-path <bridge> --binary-sha256 <hash>
   --binary-size <bytes> --relay-sha256 <hash> --attest-built-from-tree`. It prints the anchor's own hash; give that to the run
   separately, as `--anchor-sha256`.

## The private rig configuration

One JSON file per computer, readable only by its owner (`chmod 600` on macOS), never committed.

| Key | Meaning |
|---|---|
| `serials` | `{"A": …, "B": …}`: the USB serials of the two phones. |
| `run_id` | The id that the running fixtures were started with. |
| `expected_cert_sha256` | Certificate fingerprint of the fixture APK, read with `apksigner` from the new build. |
| `expected_apk_sha256` | Hash of that APK, so that a phone with an older fixture is refused. |
| `package` | Application id of the fixture. |
| `adb`, `apksigner` | Paths of the two tools. |
| `private_key` | Random hex, at least 16 bytes. Identities are stored only as hashes with this key. Never published. |
| `relay` | Path of the built relay. |
| `audit_exchange` | Windows: the exchange folder of the write monitor. |
| `radio_app` | Mac: the app that holds the radio program. |
| `baseline_result` | Mac: the result of the control run. |

## Start the fixture on each phone

```bash
adb -s <serial> shell am instrument -w -e class me.nagaev.veles.sharing.SharingInteropPhysicalTest#holdObservedPeripheral \
  -e otp23_a01 true -e otp23_run_id <run_id> <package>.test/androidx.test.runner.AndroidJUnitRunner
```

It ends after ten minutes, or earlier when `files/otp23-a01-stop` is created with `run-as`. Start it again for the next case.
The cases that control the scan want phone A on this test and phone B on `#holdUnrelatedAdvertiser`, with the same arguments;
that one ends with `files/otp23-stop`.

## Run one case

On a Mac, first make the control run once for the frozen commit: `lifecycle-driver.py --baseline-only --host <bridge>
--chrome <chrome> --output <new file>`.

```bash
python -I <src>/native-bridge/host/scripts/lifecycle-driver.py --case <id> --host <bridge> --chrome <chrome> \
  --output <new folder> --anchor <anchor> --anchor-sha256 <hash> --rig-config <file>
```

The six cases with an abrupt end (port disconnect, tab close, pipe closure) run twice: once with `--launch relay` and once
without. A case that cannot run ends `BLOCKED` with its reason. `--list-gaps` prints what the driver cannot show.

## Validate, review and record

1. A person or agent other than the operator reads the raw captures and writes `adjudication.json` into the run folder, with a
   statement for each control that only a reviewer can give.
2. `validate-evidence.py <run folder> --anchor <anchor> --cases <cases.json of the commit>` gives the verdict: `PASS`, `PARTIAL`
   (only the last output and its closing were not seen, without the relay), `FAIL` or `BLOCKED`.
3. Search the run folder for every private value of the rig before anything is copied into the repository.
4. Copy the runs to `docs/evidence/native-bridge-acceptance/<commit>/<platform>/<case>/<attempt>/`, the anchors and the used
   `cases.json` to `<commit>/`, fill the row, and run `physical-matrix.py --check-matrix`. Add `--final` before the matrix is
   offered to the owner: it also compares the checkout's bridge sources with the frozen commit.

## What the write observations do not show

- **Windows:** the creation of an empty registry key leaves no audit event. A value set in it and its deletion are recorded.
- **Mac:** the comparison sees what is left at the end, not a file that was written and removed. Folders that macOS refuses
  to the test are listed in the capture and not compared.

## Clean up after a crash

- A test registration of the host that stayed in the Windows registry: `lifecycle-driver.py --recover-registration
  --confirm-no-active-run`.
- The audit policy: `winaudit.py restore`, see above.
- The radio: switch Bluetooth on again in the computer's settings and read it back.
- The fixtures: create the two stop files, or wait ten minutes.
