# OTP-26 watch feasibility

Can the T-Watch-S3 client be written in Rust on ESP-IDF (RFC
[OTP-26](rfcs/2026-08-21-otp-external-devices.md), "Approach A": `esp-idf-svc`, `esp32-nimble` and the
repository's SPAKE2 core)? Everything here was run on emulators. No watch, radio or OTP data was used.

The harness is [`spikes/otp-26/`](../spikes/otp-26/README.md); the recorded run is in
[`spikes/otp-26/evidence/`](../spikes/otp-26/evidence).
[`summary.json`](../spikes/otp-26/evidence/summary.json) holds the figures below.
`python3 spikes/otp-26/harness.py check` recomputes the verdicts, measurements and recommendation in it
from the logs. It takes the host, tool versions and image sizes as recorded.

The evidence was recorded before the last edits to the sources: a formatting and lint change to
`firmware/src/central.rs`, and changes to the harness: failure handling, streaming the `linux` application,
and tool and Python package checks. The constraints file lists the package versions of the environments
that the recorded run used. The `linux`, `ble`, `firmware` and `qemu` legs passed again, in environments
rebuilt from that file; the evidence was not re-recorded.

## Recommendation: GO, on conditions

The rule was fixed before the recorded run: GO only when rules 1 to 5 hold and no gap lacks a written
workaround (rule 6).

| Rule | Limit | Result |
|---|---|---|
| 1. SPAKE2 vectors on Xtensa | 13 of 13 | 13 of 13 pass |
| 2. Firmware links without the `qemu` feature, and the `qemu` image boots to `done` | both | both |
| 3. Virtual BLE round trip | passes | passes |
| 4. Client login, upper end of the estimate | at most 2 s | 0.56 s |
| 5. Heap increase and stack peak of a login | 32 KiB and 16 KiB | 1.2 KiB and 6.5 KiB |
| 6. Every gap below has a workaround | yes | yes |

The GO covers the toolchain, the cryptography and the size of the work. It says nothing about radio
behaviour. The firmware RFC must settle these on hardware before it relies on them:

- The central role works against a real phone: scan, connect, MTU, discovery, notify, write.
- Login time on the chip, with flash cache misses and the BLE stack running.
- Heap and stack with NimBLE initialised. The measurement counts only Rust allocations.
- Random scalars: the ESP32-S3
  [hardware generator](https://docs.espressif.com/projects/esp-idf/en/v5.5.7/esp32s3/api-reference/system/random.html)
  is truly random only while the RF subsystem or the SAR ADC entropy source is on. Start the controller
  before the first SPAKE2 `start`, or enable a source.
- The image without the `qemu` feature boots on a real chip.
- Battery life and power states.

## Acceptance criteria

| Criterion | Answer | Evidence |
|---|---|---|
| Client login completes against the RFC vectors on Xtensa | yes, including the nine rejected fixtures | [`qemu.log`](../spikes/otp-26/evidence/qemu.log) |
| The same vectors on the ESP-IDF `linux` target | pass | [`linux.log`](../spikes/otp-26/evidence/linux.log) |
| `esp32-nimble` central builds and links for the ESP32-S3 | yes, with `--locked` | [`firmware-build.log`](../spikes/otp-26/evidence/firmware-build.log) |
| It boots under `qemu-system-xtensa` | the `qemu` variant does; the plain image does not (below) | [`qemu.log`](../spikes/otp-26/evidence/qemu.log), [`qemu-plain.log`](../spikes/otp-26/evidence/qemu-plain.log) |
| Host central does scan, connect, discover, notify against a synthetic server | yes, and a write; Bumble over a virtual link, MTU 247, 244-byte payloads | [`ble.log`](../spikes/otp-26/evidence/ble.log) |
| Timing and peak heap, with the caveat | below | [`summary.json`](../spikes/otp-26/evidence/summary.json) |
| Blockers and gaps, with a go or no-go | this report | |
| Emulation limits stated | [Emulation limits](#emulation-limits) | |

## Measurements

Instruction counts of the client (role B), median of five logins under `-icount shift=0`, where one
instruction is 1 ns of virtual time:

| Operation | Instructions | Estimate at 240 MHz (1.5 cycles per instruction, ±50 %) |
|---|---|---|
| `start` (code transform, random scalar, point) | 29,915,000 | 187 ms (93 to 280) |
| `exchange` | 30,030,000 | 188 ms (94 to 282) |
| `confirm` | 12,000 | under 0.2 ms |
| `finish` | 11,000 | under 0.2 ms |
| **login** | **59,967,000** | **375 ms (187 to 562)** |

The 1.5 cycles per instruction is an assumption, not a measurement, and the ±50 % is the RFC's caveat.
Real hardware may differ. The run without `-icount` took 60 ms per login of host time, which says
nothing about the chip.

| Memory | Bytes |
|---|---|
| Increase of Rust heap during one login | 1,192 |
| Rust heap at that moment, with the parsed fixtures | 104,312 |
| Stack peak of the thread that runs the logins (32 KiB given) | 6,676 |
| Lowest free heap over the whole run | 168,348 |
| Application size, plain / `qemu` image (1,536,000 available) | 901,648 / 899,024 |

Host of the recorded run: AMD Ryzen 7 9800X3D, 16 logical cores, 30 GiB, Ubuntu 26.04.1 under WSL2,
kernel 6.18.58.1. The emulator is Espressif's QEMU 9.2.2 (`esp_develop_9.2.2_20261109`).

## Pins

The pins are in [`pins.json`](../spikes/otp-26/pins.json), the lockfiles,
[`ble/requirements.txt`](../spikes/otp-26/ble/requirements.txt) (with hashes) and
[`idf-python.constraints.txt`](../spikes/otp-26/idf-python.constraints.txt) (versions of the ESP-IDF
Python packages, without hashes). The `apt` packages of the container are not pinned.

| Item | Version |
|---|---|
| esp toolchain | `rustc 1.100.0-nightly (860c29730 2026-11-16)`, espup 0.17.1 |
| ESP-IDF | v5.5.7, commit `90072eb93770b5edeea9fe97456a240fc71645fd` |
| `esp-idf-svc`, `esp32-nimble`, `embuild` | 0.54.2, 0.14.0, 0.33.8 |
| held back in the firmware lockfile | `libc` 0.2.191, `rustix` 1.1.6 |
| `ldproxy`, `espflash` | 0.3.5, 4.6.0 |
| Bumble | 0.0.236 |
| container base | `ubuntu:24.04`, by digest |

## Build friction

- **`libc` 0.2.192 breaks the build.** It no longer declares `flock` for ESP-IDF, and the checks of
  `esp-idf-sys` 0.39.0 refer to it ([esp-rs/esp-idf#673](https://github.com/esp-rs/esp-idf/issues/673),
  closed, with no newer `esp-idf-sys` release on 2026-12-26). `rustix` 1.1.7 requires the newer
  `libc`, so both are held back.
- **The plain image hangs in QEMU before `app_main`.** The ADC driver that `esp-idf-svc` brings in
  calibrates at boot and waits for a done bit that QEMU never sets (`read_cal_channel`, found by reading
  the program counter while planning). The `qemu` feature wraps `adc_calc_hw_calibration_code` with a stand-in
  that returns 0. This is the only source difference between the two images.
- **QEMU's cycle counter is not the chip's.** `CCOUNT` advances at 40 MHz while the application
  reports 240 MHz (observed while planning), so the harness times with virtual nanoseconds.
- **QEMU needs `libpixman`, SDL2 and `libslirp`**, hence the container.
- Cargo warns that it drops the `cdylib` crate type of `veles-crypto` on Xtensa. Harmless.
- The first build downloads the toolchains and compiles ESP-IDF. With an empty harness cache, but
  cargo's registry already filled, the whole run took under five minutes on the host above.
- `pip` fills a small `/tmp`, so the harness keeps temporary files below its cache.

## Central-role gaps in `esp32-nimble` 0.14.0

Read from the crate's source. None of them was exercised, because the controller does not start in
QEMU.

| Need | State | Workaround |
|---|---|---|
| Negotiated MTU | `connect` waits for the exchange; `client.desc()?.mtu()` reads it | none needed |
| Preferred MTU | set on the device before `connect` | none needed |
| Connect timeout | fixed at 30 s, no setter | an application timer that calls `ble_gap_conn_cancel()` |
| Disconnect on drop | dropping a connected client detaches its events and leaves the link up | call `disconnect` and wait for `on_disconnect` before dropping |
| Notifications | a callback that runs in the NimBLE host task; no stream | copy into a channel and return |
| Long writes | `write_value(.., false)` above MTU − 3 turns into a write with response | check the length first; the Veles write characteristic takes no response |
| Concurrent clients | limited by `CONFIG_BT_NIMBLE_MAX_CONNECTIONS` (3 here) | the watch needs one |
| Bond storage | `bonded_addresses`, `delete_bond`; not persisted unless `CONFIG_BT_NIMBLE_NVS_PERSIST` | Veles keeps its own trust; enable persistence only if bonding is wanted |

## Board support

Pins are from the vendor's
[`t-watch-s3` branch](https://github.com/Xinyuan-LilyGO/TTGO_TWatch_Library/tree/9884d62113cd2f7aa77cd179c346b9017eb08301)
(`src/utilities.h`, `src/LilyGoLib.cpp`). Crate facts are from the published sources; none was run.
An agent task is one pull request with its tests, not counting time on the hardware.

| Part | Candidate | Licence | Ours to write | Agent tasks |
|---|---|---|---|---|
| ST7789, 240×240, SPI (MOSI 13, SCLK 18, CS 12, DC 38, backlight 45, no reset pin) | `mipidsi` 0.10.0: model, offsets and sleep | MIT | backlight PWM, offsets for this panel | 1 |
| FT6336 touch, own I²C bus (SDA 39, SCL 40, INT 16) | `ft6x06-rs` 0.3.0, last release 2024-10 | MIT text in a licence file | interrupt handling, gestures; verify the FT6336 register match | 1 |
| AXP2101 power (SDA 10, SCL 11, INT 21) | `axp2101-embedded` 0.3.0: ALDO, BLDO and DC3 rails | MIT | the rail table: ALDO1 RTC, ALDO2 backlight, ALDO3 touch, ALDO4 radio, BLDO2 haptics, BLDO1 or DC3 for GPS by board revision | 1 to 2 |
| PCF8563 clock | a small I²C driver | to check | time for the UI | under 1 |
| BMA423 motion | none surveyed | to check | wrist wake, optional | 1 if wanted |
| DRV2605 haptics | a small I²C driver | to check | one buzz pattern | under 1 |

A wrong rail setting can stop the board, so the power task needs the hardware. A UI library is not
chosen: `slint` 1.19.1 is offered under GPL-3.0, a royalty-free or a commercial licence, and none of
the three is allowed by [`licenses.toml`](../licenses.toml).

## Emulation limits

- QEMU counts instructions. It models no flash or PSRAM latency and no cache, so the milliseconds are
  an estimate.
- No radio: `BLEDevice::take()` ends in a `LoadStorePIFAddrError` panic inside the controller's memory.
  The central code is compiled and linked but never ran.
- The random generator, ADC and other peripherals are not the chip's.
- The virtual BLE round trip is Bumble on both ends. It proves the GATT flow with the frozen UUIDs,
  not the firmware's stack and not a phone.

## Next steps

1. A firmware RFC that takes the conditions above as its first milestone on real hardware.
2. OTP-27 can reuse the Bumble central and the pinned QEMU setup.
3. Drop the `libc` and `rustix` holds when `esp-idf-sys` releases the fix.
