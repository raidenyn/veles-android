# watch-feasibility-harness Specification

## Purpose

A research harness that shows on emulators whether a Rust watch client on ESP-IDF can run the product's SPAKE2 core and a BLE central, keeps its evidence in the repository and changes no product code.

## Requirements

### Requirement: SPAKE2 vectors on the watch targets
The harness MUST run the pinned SPAKE2 core from `rust/veles-crypto`, unmodified, against the committed SPAKE2 fixtures of `protocol/v1/fixtures/crypto.json` on the ESP-IDF `linux` target and on an ESP32-S3 image under `qemu-system-xtensa`. The run MUST cover the RFC 9382 anchor vectors, the Veles pairing vectors and the rejected pairing vectors.

#### Scenario: Client login completes on Xtensa
- **WHEN** the ESP32-S3 image runs under QEMU
- **THEN** each positive fixture yields the committed points, confirmations and shared key, and each rejected fixture is refused

#### Scenario: A vector is skipped
- **WHEN** an application omits a fixture that `crypto.json` contains
- **THEN** the run fails, although every reported vector passed

#### Scenario: The run ends early
- **WHEN** the console output stops or shows a panic before the `done` line
- **THEN** the run fails

### Requirement: BLE central builds for the ESP32-S3
The harness MUST compile and link firmware for `xtensa-esp32s3-espidf` that contains the `esp32-nimble` central configuration, and MUST boot it under `qemu-system-xtensa` to its application code. Any difference between the booted image and the plain configuration MUST be limited to a named build feature and stated in the report. The harness MUST NOT claim radio behaviour from this run.

#### Scenario: Image with the central boots
- **WHEN** the `qemu` variant starts in QEMU
- **THEN** the application reports that the central is linked and reaches the `done` line

#### Scenario: Controller start fails in the emulator
- **WHEN** the firmware tries to start the BLE controller after the `done` line
- **THEN** the outcome is recorded as an emulation limit and does not change the verdict

### Requirement: Virtual BLE round trip
The harness MUST run a scripted host BLE central against a synthetic GATT server over a virtual HCI link, using the frozen Veles service and characteristic UUIDs. It MUST cover scan, connect, MTU exchange, discovery, subscription, notification, write and disconnection, and keep a trace.

#### Scenario: Round trip passes
- **WHEN** the central finishes with a negotiated MTU of at least 185 and both payloads arrive unchanged
- **THEN** the leg passes and its trace holds every step in order

#### Scenario: A step is missing
- **WHEN** the trace lacks a step or a payload differs
- **THEN** the leg fails

### Requirement: Timing and memory measurements
The harness MUST record, for a client login on the emulated ESP32-S3, the instruction count of each operation, the estimated time with its assumptions and the ±50 % caveat, the heap and stack that the login itself needs at its peak, together with the specification of the host.

#### Scenario: Estimate is labelled
- **WHEN** the report gives a login time
- **THEN** it shows the instruction count, the assumed cycles per instruction and the band, and says that hardware may differ

### Requirement: Reproducible pins
The harness MUST pin every toolchain, crate, emulator, container base image and Python package it uses, MUST build with locked dependencies, and MUST stop with exit code 2 when a required tool is missing or has another version.

#### Scenario: Downloaded emulator differs
- **WHEN** the SHA-256 of the QEMU archive differs from the pin
- **THEN** setup stops with exit code 2 and does not use the archive

### Requirement: Recorded evidence and recommendation
The repository MUST keep the harness, its logs, the vector results, the BLE trace, the measurements and a written report with an explicit GO or NO-GO for Approach A. An offline check MUST judge the committed logs again. The recommendation MUST follow the rule fixed in the change's design, and the report MUST state the emulation limits, the crate pins, the build friction, the central-role API gaps and the board-support gap for the ST7789, FT6336 and AXP2101.

#### Scenario: Evidence no longer matches the summary
- **WHEN** a committed log is changed so that its verdict or figures differ from `summary.json`
- **THEN** the offline check fails with exit code 1

#### Scenario: Evidence holds no private data
- **WHEN** evidence is recorded
- **THEN** it contains no user name, host name, absolute home path, key, scalar or pairing code

### Requirement: Separation from the product
The harness MUST NOT change files under `rust/`, `protocol/`, `android/`, `web-extension/` or `native-bridge/`, MUST NOT add a dependency to a product manifest, and MUST stay under the repository's complexity limit.

#### Scenario: A harness file changes
- **WHEN** a pull request changes only files under `spikes/`
- **THEN** CI selects the `complexity` node and no other node, and every changed path is accounted for
