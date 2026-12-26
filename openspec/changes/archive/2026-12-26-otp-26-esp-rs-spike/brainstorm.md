## Design Summary

OTP-26 is a feasibility spike. It answers one question for the follow-up firmware RFC: can the watch client be pure Rust on ESP-IDF (Approach A: `esp-idf-svc` + `esp32-nimble` + the OTP-03 SPAKE2 core)?

The result is a disposable harness in `spikes/otp-26/`, its recorded evidence, and a written go/no-go report in `docs/otp-26-watch-feasibility.md`. No product code changes: `rust/`, `protocol/`, `android/`, `web-extension/` and `native-bridge/` stay byte-identical.

The harness has four legs, driven by one Python command line:

1. **linux**: the SPAKE2 vector run as an ESP-IDF application on the ESP-IDF `linux` target. Fast iteration.
2. **ble**: a scripted Bumble central against a synthetic Bumble GATT server over a virtual HCI link: scan, connect, MTU, GATT discovery, subscribe, notify, write. Uses the frozen Veles UUIDs.
3. **firmware**: an ESP32-S3 image with the SPAKE2 core and the `esp32-nimble` central code, compiled and linked for `xtensa-esp32s3-espidf`.
4. **qemu**: that image booted under `qemu-system-xtensa -machine esp32s3`: vectors on Xtensa, instruction counts, heap and stack peaks, and a recorded attempt to start the BLE controller.

## Outcome

Outcome: ready
Authority: the accepted RFC `docs/rfcs/2026-08-21-otp-external-devices.md`, section `### OTP-26`, named by the issue; `openspec/decision-policy.md` trusts it as owner approval for the scope it settles.
Assumptions (all tested on 2026-12-26 with a throwaway probe outside the repository, removed afterwards):
- The OTP-03 core builds unchanged for Xtensa — `veles-crypto` with its existing `conformance` feature compiled as a path dependency for `xtensa-esp32s3-espidf` with the esp toolchain rustc 1.100.0-nightly (860c29730 2026-11-16). Cargo only warns that it drops the `cdylib` crate type.
- `esp-idf-svc` 0.54.2, `esp32-nimble` 0.14.0 and ESP-IDF v5.5.7 build together — yes, but only with `libc` held at 0.2.191 and `rustix` at 1.1.6. `libc` 0.2.192 (2026-12-20) no longer declares `flock` for espidf and `esp-idf-sys` 0.39.0 checks it; upstream issue esp-rs/esp-idf#673 is fixed but not released. A committed `Cargo.lock` and `--locked` carry the pin.
- The image boots in QEMU — the unmodified image does **not** reach `app_main`. It spins in `read_cal_channel` (`components/hal/adc_hal_common.c:128`), called by the ESP-IDF constructor `adc_hw_calibration`, which waits for an ADC done bit that QEMU never sets. The ADC driver comes with `esp-idf-svc`, not with BLE. Wrapping the one symbol `adc_calc_hw_calibration_code` at link time makes the image reach `app_main` with NimBLE linked.
- SPAKE2 completes on Xtensa under QEMU — five full A/B exchanges passed.
- The BLE controller cannot start in QEMU — `BLEDevice::take()` ends in a `LoadStorePIFAddrError` panic at 0x3fc00100, inside the controller's memory. This is the limit the RFC states; it is recorded, not worked around.
- Timing is measurable — QEMU's `CCOUNT` runs at 40 MHz while the application reports a 240 MHz CPU, so raw cycle counts are wrong by a factor of six. `-icount shift=0` makes virtual time equal the instruction count and is repeatable: 29.92 M instructions for `start` and 30.03 M for `exchange`, spread below 0.01 % over ten samples in two runs. `opt-level = 3` saves 3 %.
- Bumble 0.0.236 does the round trip on Python 3.14 — scan, connect, MTU 247, discovery and a 200-byte notification over `LocalLink` passed in about 2 seconds.
- The ESP-IDF `linux` target can link the core — a Rust `staticlib` built with the repository's own 1.98.0 toolchain linked into an ESP-IDF v5.5.7 `linux` application and ran.
- QEMU can run without root on the host — the Espressif build needs `libpixman`, `SDL2` and `libslirp`, which this host lacks; an Ubuntu 24.04 container supplies them.
Constraints:
- No real hardware, radio, OTP data, trust storage, UI or production code (RFC OTP-26, Exclusions).
- Emulation limits are stated in the report; no radio claim (RFC OTP-26, Acceptance criteria).
- Every new function scores at most 15; `spikes/` stays measured (`.agents/rules/repo-cognitive-complexity.md`).
- Unit tests neither sleep nor read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Every path is accounted for in `.github/components.json`; a measured file selects `complexity` (`docs/ci.md`, `scripts/tests/test_components.py`).
- Harness, skill, rule and configuration files name no issue number or board (`.agents/rules/repo-project-board.md`). The task id `OTP-26` is an RFC name, used the same way by `docs/otp-23-windows.md`.
- A new capability needs a documentation-site page (`docs/AGENTS.md`).
- Behaviour changes need a device run (`.agents/hooked-rules/repo-real-device-testing.md`): this change alters no Android, extension or shared code, so the rule's exemption applies; the harness runs are the real-environment evidence.

## Approach and alternatives

One Rust library (`spikes/otp-26/core`) runs the vectors and prints results. Two thin front ends call it: a static library inside an ESP-IDF `linux` application, and the ESP32-S3 firmware. The driver judges only the printed result lines, so both front ends are held to the same checks.

- **BLE central: Bumble rather than a native NimBLE Linux port.** The RFC allows either. Bumble is one pinned Python package, already proven here, and is the client OTP-27 names first. A NimBLE port would exercise code nearer to `esp32-nimble`, but needs its own HCI bridge and still would not run `esp32-nimble` itself.
- **QEMU workaround: a link-time wrap rather than patching ESP-IDF or dropping components.** The wrap touches one symbol, sits behind a Cargo feature named `qemu`, and leaves the BLE configuration as it would ship. The image without the feature is built and booted as well, and its hang is recorded.
- **Containers for QEMU and the `linux` target only.** The Xtensa build runs on the host with the esp toolchain, as the earlier hardware pipeline spike (branch `spike/watch-pipeline`) does.

## Key Decisions

- Location `spikes/otp-26/`: it is neither product code nor the RFC's Appendix A `watch/` layout. The earlier pipeline spike used the same parent folder on its branch.
- The harness depends on `rust/veles-crypto` by path with the existing `conformance` feature, and reads `protocol/v1/fixtures/crypto.json` in place, so there is no second copy of the core or of the vectors.
- Tool downloads go to `$VELES_OTP26_CACHE`, else `~/.cache/veles-otp26`, following the complexity tools.
- Timing is reported as a band computed from the instruction count: `instructions × CPI / 240 MHz`, with the assumed cycles per instruction stated, and the RFC's ±50 % caveat next to it. Host wall time is recorded too, labelled as not a hardware figure.
- No CI job runs the harness: it needs about 6 GB of tools and gates nothing. CI covers only the complexity limit on its sources.
- The recommendation follows a fixed rule, written before the evidence (see `design.md`), so the result cannot be argued into place afterwards.

## Work decisions

Design: detailed — the result-line format, the verdict rules and the go/no-go rule are contracts that two implementers could otherwise settle in incompatible ways.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — the legs share the result-line and verdict modules, and the Xtensa work depends on the core crate, so splitting them would only add hand-offs.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — every assumption that could change the approach was tested by the probe before planning.
- Reversible: holds — it adds a disposable folder, a report and one path-map entry; nothing is removed, renamed or migrated.
- No staged review required: holds — the RFC names the toolchain, `esp32-nimble`, Bumble and QEMU, so no Ask or Stop row applies to the planned work.
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`, by the criteria.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 (medium effort) for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- New research dependencies, all named by the RFC section and used only under `spikes/otp-26/`: `esp-idf-svc` and `esp32-nimble` (with `embuild`, the esp-rs build helper), Bumble, and Espressif's QEMU. They enter no product manifest.
- `libc` and `rustix` are held one release back in the harness lockfile, because `esp-idf-sys` 0.39.0 does not build with the newest `libc`.
- The QEMU image replaces one ADC calibration function, because QEMU's ESP32-S3 has no working ADC. Without it no image that links `esp-idf-svc`'s ADC driver boots.
- Reviewer: claude-opus-5-6 (medium effort) for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: 2 rounds, no critical or high finding open. Round 1's three high findings (a failed leg's log lost, no exit 2 for an unusable tool on a single leg, a hung `linux` application reported as a missing tool) are fixed.
- Deferred low findings: an interrupt ends in a traceback; an unusable cache path gives a traceback; the download has no timeout; the firmware subscribes with an unacknowledged CCCD write; the report does not state the opt-level; two stream tests use the real clock; `all` loses leg logs when a later leg stops with a tool error; `ble` has no pre-check for a half-installed or stale Bumble environment.
- The evidence was recorded before the last source edits (firmware format and lint, harness failure handling). The legs passed again and the report says so; the evidence was not re-recorded.
- Head review round 1: the ESP-IDF Python packages are pinned by version, not by hash, in `spikes/otp-26/idf-python.constraints.txt`, applied through `PIP_CONSTRAINT`.

## Open Questions

None that block implementation. Real radio behaviour, real timing and battery life remain for physical hardware, as the RFC says.
