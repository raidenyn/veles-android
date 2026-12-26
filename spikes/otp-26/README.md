# Watch feasibility harness (OTP-26)

A disposable research artifact. It shows on emulators whether a T-Watch-S3 client can be written in
Rust on ESP-IDF, using the repository's SPAKE2 core. It is not product code, and CI does not run it
(CI only checks its complexity). The result is in
[`docs/otp-26-watch-feasibility.md`](../../docs/otp-26-watch-feasibility.md).

## Prerequisites

- Linux on x86_64, Docker that your user may use, Python 3.11 or later, Git and a C compiler.
- About 10 GB of free disk space.
- The pinned tools. `setup` checks them, installs none, and prints the command for a missing one:

```sh
cargo install espup@0.17.1 --locked && espup install --toolchain-version 1.100.0.0
rustup toolchain install 1.98.0
cargo install ldproxy@0.3.5 --locked
cargo install espflash@4.6.0 --locked
```

Every other version, URL and digest is in [`pins.json`](pins.json), the lockfiles,
[`ble/requirements.txt`](ble/requirements.txt) (with hashes) and
[`idf-python.constraints.txt`](idf-python.constraints.txt) (versions of the ESP-IDF Python packages, without
hashes). The `apt` packages of the container are not pinned.

## Reproduce

From the repository root:

```sh
python3 spikes/otp-26/harness.py all
```

This runs `setup`, the four legs and nothing else. The first run downloads about 4 GB and compiles
ESP-IDF, so it takes a long time. The single steps are:

| Command | What it does |
|---|---|
| `setup` | checks the host tools; downloads ESP-IDF and QEMU; builds the container and the Python environments |
| `linux` | the vectors as an ESP-IDF application on the `linux` target |
| `ble` | the virtual BLE round trip |
| `firmware` | both ESP32-S3 images, `plain` and `qemu` |
| `qemu` | boots the images; needs `firmware` |
| `all` | all of the above; `all --record` also writes [`evidence/`](evidence) |
| `check` | judges the committed evidence again; needs none of the tools |

Exit codes: 0 pass, 1 a failed check, 2 a missing tool or a usage error.

Each leg writes its log to `<cache>/logs/`; a failed leg prints the end of it and the path.

Downloads and builds go to `$VELES_OTP26_CACHE` (an absolute path), else `~/.cache/veles-otp26`.
Temporary files go below it too, unless `TMPDIR` is set.

The Python unit tests need no toolchain; the crate tests need Rust 1.98.0:

```sh
cd spikes/otp-26 && python3 -m unittest discover -s tests -t .
cd core && cargo test --locked
```

## What is real and what is emulated

| Layer | State |
|---|---|
| SPAKE2 core (`rust/veles-crypto`) and its fixtures | real, unmodified, read in place |
| Xtensa code generation and the ESP32-S3 image | real build of the chip target |
| ESP32-S3 CPU | emulated by QEMU; instructions are counted, cache and memory timing are not modelled |
| Time | virtual: one instruction is 1 ns under `-icount shift=0`; milliseconds are an estimate |
| Heap and stack peaks | real allocations and FreeRTOS high-water mark of the emulated run |
| ADC calibration at boot | replaced in the `qemu` image only, because QEMU has no working ADC |
| BLE controller and radio | not emulated; starting the controller fails in QEMU |
| Central code (`esp32-nimble`) | compiled and linked for the chip, never executed |
| Virtual BLE round trip | real host BLE stack of Bumble on both sides over a virtual link; no firmware code |
| `linux` target | the same Rust core in an ESP-IDF application on the host CPU |
