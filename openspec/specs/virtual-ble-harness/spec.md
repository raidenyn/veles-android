# virtual-ble-harness Specification

## Purpose

Lets watch-side development and checks of the synthetic transport run without Bluetooth hardware, by joining the emulated phone to a simulated watch over a virtual controller.

## Requirements

### Requirement: Virtual link between the app and a simulated watch
The harness MUST run the unmodified Veles debug app in an Android emulator whose Bluetooth controller is virtual, and MUST connect a scripted BLE central to the app's sharing service through that controller. It MUST use the frozen Veles service and characteristic UUIDs and MUST NOT use a real radio, phone or watch.

#### Scenario: The central reaches the sharing service
- **WHEN** sharing is on in the emulated phone and the central scans
- **THEN** it finds the Veles service, connects, negotiates an MTU of at least 185, discovers both characteristics and subscribes

#### Scenario: The run is isolated
- **WHEN** a run is in progress
- **THEN** the emulator and the central run in a container without network access, and no adb server or device of the host is used

### Requirement: Protected synthetic exchange
One judged run MUST carry an enrollment with the pairing code shown by the phone, two authenticated reconnects with different session prefixes, a pull of five synthetic records, one synthetic push and its acknowledgement. Success MUST be confirmed on both ends: the phone MUST show the enrolled peer as active, and MUST log the acknowledgement of the pushed event id. At least one record MUST cross the link in more than one fragment.

#### Scenario: Complete run
- **WHEN** every step passes on both ends
- **THEN** the run passes and its trace holds every step in the fixed order

#### Scenario: Phone does not confirm
- **WHEN** the client reports success but the phone shows no active peer, or logs no acknowledgement of the pushed event
- **THEN** the run fails

#### Scenario: Step missing
- **WHEN** a step is missing, repeated or out of order in the trace
- **THEN** the run fails

### Requirement: Refusals over the virtual link
The judged run MUST include an enrollment with a wrong code, which MUST fail and leave no peer on either end, and a reconnect after the phone revoked the client, which MUST end in the generic rejection without any protected record.

#### Scenario: Wrong code
- **WHEN** the client enrolls with a code that differs from the shown one
- **THEN** the enrollment fails, neither end stores a peer, and a later enrollment with the right code passes

#### Scenario: Revoked client
- **WHEN** the revoked client starts a reconnect
- **THEN** it receives the generic rejection frame and no protected record

### Requirement: Setup reliability measurement
The harness MUST measure reliability over at least three cold boots with at least five runs each, every run starting from cleared app data. It MUST record each boot and run with its duration, and the failed step of a failed run. A failed run MUST be counted and MUST NOT be retried.

#### Scenario: A run fails
- **WHEN** one of the measured runs fails
- **THEN** it is recorded with its failed step, the remaining runs continue, and the success rate falls

### Requirement: Pinned and reproducible setup
The harness MUST pin the emulator, platform tools, system image, container base image and Python packages by digest. Setup MUST stop with exit code 2 when a digest differs, when a required tool or `/dev/kvm` is missing, or when the user has not accepted the Android SDK licence. The instructions MUST let a second machine reproduce the run from a clean checkout.

#### Scenario: Downloaded archive differs
- **WHEN** the SHA-256 of a downloaded archive differs from the pin
- **THEN** setup stops with exit code 2 and does not use the archive

#### Scenario: Licence not accepted
- **WHEN** setup runs for the first time without the acceptance option
- **THEN** it stops with exit code 2, names the licence and downloads nothing

### Requirement: Recorded evidence
The repository MUST keep the harness, the run trace, the link and phone logs, the reliability log and a summary. An offline check, which needs none of the tools, MUST judge the committed logs again.

#### Scenario: Evidence no longer matches the summary
- **WHEN** a committed log is changed so that its verdict or figures differ from `summary.json`
- **THEN** the offline check fails with exit code 1

#### Scenario: Evidence holds no secret
- **WHEN** evidence is recorded
- **THEN** it contains no pairing code, installation id, public key, fingerprint, synthetic code value, user name, host name or absolute home path

### Requirement: Adoption recommendation
A written report MUST give the recommendation that follows from the rule fixed in the change's design. It MUST state which layers are real and which are emulated, and for every Gate B matrix journey and every Gate C item whether it can adopt the harness, can adopt it in part, or needs physical devices. The harness MUST NOT fill a row of the Gate B matrix.

#### Scenario: Gate B journey not classified
- **WHEN** the Gate B matrix names a journey that the report does not classify
- **THEN** the harness's unit tests fail

### Requirement: Separation from the product
The harness MUST NOT change files under `rust/`, `protocol/`, `android/`, `web-extension/` or `native-bridge/`, MUST NOT add a dependency to a product manifest, and MUST stay under the repository's complexity limit.

#### Scenario: Harness removed
- **WHEN** `spikes/otp-27/` is deleted
- **THEN** every product build and check behaves as before
