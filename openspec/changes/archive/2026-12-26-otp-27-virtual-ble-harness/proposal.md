## Why

The watch client and the Gate B and C checks need a phone, a second Bluetooth device and somebody to operate them. That blocks watch development and keeps the protected transport out of automated runs. The RFC asks for proof that the synthetic transport can be exercised end to end on virtual Bluetooth, and for a clear statement of what such a run can and cannot replace. The parts now exist: the sharing service, reconnect, enrollment, the client-agnostic scripted client and the pinned Bumble central.

## What Changes

- Add a disposable research harness in `spikes/otp-27/`: the unmodified debug app in an Android emulator with its virtual Bluetooth controller, and a simulated watch client that scans, connects, enrolls with a pairing code, reconnects, pulls, receives a push and acknowledges it.
- Judge each run from a trace, including a refused wrong code, a fragmented record and a refused reconnect after a revoke.
- Measure setup reliability over several cold boots and fresh app states.
- Commit the evidence: trace, link log, phone log, reliability log and summary, with an offline check.
- Add the report `docs/otp-27-virtual-ble-harness.md`: results, real and emulated layers, reproduction, limits, and which Gate B and C criteria can adopt the harness.

No product code, protocol file or product dependency changes. CI does not run the harness.

## Capabilities

### New Capabilities
- `virtual-ble-harness`: what the OTP-27 harness proves, how it judges a run, what evidence it keeps, and how the adoption recommendation follows from it.

### Modified Capabilities

None.

## Impact

- New: `spikes/otp-27/`, `docs/otp-27-virtual-ble-harness.md`, and, in the archive commit, `docs/dev/specs/virtual-ble-harness.mdx` with its `docs.json` entry.
- Research dependencies, used only by the harness: the Android emulator, platform tools and an Android 16 system image, and Bumble with its `android` extra. They enter no product manifest, SBOM or release.
- Reads, without changing them: the debug APK, the generated WASM package, and the TypeScript client in `web-extension/src` and `web-extension/test/gate-b`.
- Path ownership needs no change: `spikes/` already selects only the `complexity` node.
