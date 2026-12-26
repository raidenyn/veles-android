# Virtual BLE end-to-end harness

A disposable research harness. It runs the unmodified Veles debug app in an Android emulator inside a
container, gives the emulator a virtual Bluetooth controller (netsim), and lets a scripted watch
enroll, reconnect, pull, take a push and acknowledge it. No radio, phone or watch is involved. The
results and the adoption recommendation are in
[`docs/otp-27-virtual-ble-harness.md`](../../docs/otp-27-virtual-ble-harness.md).

## Prerequisites

- Linux on x86_64 with KVM (`/dev/kvm` exists).
- Docker, usable by your user without `sudo`.
- Python 3.11 and Node 22, or later.
- The Android build tools that [`BUILD.md`](../../BUILD.md) lists (JDK 21, Android SDK, the pinned
  NDK and Rust), because `build` builds the app and the WASM package from this checkout.
- 12 GB of free disk space.

## Commands

Run them from the repository root.

```sh
python3 spikes/otp-27/harness.py setup --accept-android-sdk-license
python3 spikes/otp-27/harness.py build
python3 spikes/otp-27/harness.py run
```

| Command | What it does |
| --- | --- |
| `setup` | Downloads the pinned emulator, platform tools and system image, checks their SHA-256 and builds the container image. The first time, it needs `--accept-android-sdk-license`: the licence is yours to accept. |
| `build` | Builds the debug APK and the WASM package, and installs the extension's npm packages. |
| `run` | One judged run of 13 steps. |
| `reliability` | Boots from scratch `--boots` times (3) and plays `--runs` runs (5) on each. |
| `all` | `setup`, `build`, `run` and `reliability`. With `--record` it writes `evidence/`. |
| `check` | Judges the committed evidence again. It needs Python only. |

Downloads and run folders go to `~/.cache/veles-otp27`. Set `VELES_OTP27_CACHE` to an absolute path
to use another folder. Nothing in a run uses the network: the container has none.

Exit codes: `0` passed, `1` a check failed, `2` a tool is missing or the command was wrong. An
interrupted run exits with `130` and removes its container.

To record new evidence, commit your changes first, then run `all --record`: the summary names the
commit and says whether the inputs differed from it.

## Tests

The unit tests need neither Docker nor the SDK.

```sh
python3 -m unittest discover -s spikes/otp-27/tests -t spikes/otp-27
web-extension/node_modules/.bin/tsc --noEmit -p spikes/otp-27/client/tsconfig.json
```

The second command needs `build` (or `npm ci` and `./gradlew rustWasm`) to have run.

## What is real

| Layer | In this harness |
| --- | --- |
| Veles app, its service and its phone-side crypto | Real: the debug APK of this checkout |
| Android Bluetooth stack above HCI, GATT server, advertising | Real |
| Record and procedure PDUs, fragmentation | Real |
| Watch protocol side | The extension's production TypeScript engine, driven by the Gate B scripted client |
| Watch radio side | A Bumble central, not watch firmware |
| Bluetooth controller, radio, timing, power | Emulated or absent |

## When something is missing

- **`/dev/kvm`**: enable virtualisation in the firmware, or nested virtualisation in the virtual
  machine. The harness passes the device's group into the container, so your user need not be in it.
- **Docker**: install it and add your user to the group that may use it. Check with `docker version`.
- **An archive no longer downloads**: the error names the URL. Choose another revision on purpose by
  changing `pins.json` (URL, revision and SHA-256).
- **A step fails**: the output names the step and the missing text or reply. `run` again starts from
  cleared app data.
