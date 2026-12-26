## Why

The RFC names a T-Watch-S3 (ESP32-S3) watch as the second client class and expects its firmware to be pure Rust on ESP-IDF, reusing the pinned SPAKE2 core. Nobody has shown that this core builds and runs on Xtensa, how long a login takes there, or that the chosen BLE central crate links for the chip. The follow-up firmware RFC needs that evidence before anyone commits to firmware. The task gathers it on emulators, so it needs no watch.

## What Changes

- Add a disposable research harness in `spikes/otp-26/` with four legs: the ESP-IDF `linux` target, a virtual BLE round trip, the ESP32-S3 firmware build, and a QEMU run of that firmware.
- Run the committed SPAKE2 vectors on both the `linux` and the Xtensa build, and measure instruction counts, peak heap and stack on Xtensa.
- Commit the recorded evidence: build logs, vector results, the BLE trace, the measurements and the host specification.
- Add the report `docs/otp-26-watch-feasibility.md`: tool and crate pins, build friction, central-role API gaps, the board-support survey (ST7789, FT6336, AXP2101), emulation limits and an explicit go or no-go for Approach A.
- Account for `spikes/` in `.github/components.json`, so that its code stays under the complexity limit and nothing else is selected.

No product code, protocol file or product dependency changes. The harness is not run by CI.

## Capabilities

### New Capabilities
- `watch-feasibility-harness`: what the OTP-26 harness proves, how it judges a run, what evidence it keeps, and how the go/no-go recommendation follows from it.

### Modified Capabilities

None.

## Impact

- New: `spikes/otp-26/`, `docs/otp-26-watch-feasibility.md`, and, in the archive commit, `docs/dev/specs/watch-feasibility-harness.mdx` with its `docs.json` entry.
- Changed: `.github/components.json` (one path), its tests in `scripts/tests/test_components.py`, and `docs/ci.md` where it lists the paths.
- Research dependencies, used only by the harness: `esp-idf-svc`, `esp32-nimble`, `embuild`, ESP-IDF, Espressif QEMU and Bumble. They enter no product manifest, SBOM or release.
- Reads `rust/veles-crypto` and `protocol/v1/fixtures/crypto.json` without changing them.
