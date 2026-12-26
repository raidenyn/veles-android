## 1. Pure modules

- [x] 1.1 Add paths, pins, scrubbing, the trace writer and `judge_run`. Outcome: `python3 -m unittest discover -s tests -t .` in `spikes/otp-27` passes, with a failing case for every rule of the trace table in `design.md`. (evidence: unittest discover in spikes/otp-27, 24 pass, at 19b274f)
- [x] 1.2 Add reliability figures, the adoption rule, the summary and the offline check. Outcome: unit tests cover each recommendation, an altered log and a leaked secret. (evidence: unittest discover, 37 pass, at 239ec56)

## 2. Emulated phone

- [x] 2.1 Add `setup` and `build`: licence, downloads, container image, APK and client packages. Outcome: `setup` succeeds from an empty cache; a wrong digest, a missing tool and a missing acceptance each exit 2. (evidence: unittest 56 pass; setup from an empty cache and build ran, at 2377a11)
- [x] 2.2 Add the emulator and phone control. Outcome: from a cold boot the driver turns sharing on and reads a pairing code without fixed coordinates; unit tests run on recorded UI dumps. (evidence: unittest 78 pass; two fresh rounds read a code in the emulator, at eea00dd)

## 3. Simulated watch

- [x] 3.1 Add the Bumble link with fragmentation. Outcome: unit tests cover the size rules at MTU 185, 515 and 517 and each malformed fragment; the link connects to the running app. (evidence: unittest pass; link connected at MTU 517 and 185 in the emulator, at 7c8fb7a)
- [x] 3.2 Add the protocol client with the step protocol. Outcome: it type-checks, and `enroll`, `session`, `pull`, `push`, `ack` and `rejected` work against the emulated phone. (evidence: tsc passes; every request returned the trace values in the emulator, at 493890f)

## 4. Runs and evidence

- [x] 4.1 Add the scenario and the `run` command. Outcome: `harness.py run` passes all 13 steps from a cold boot, and a failed step ends the run with its name and leaves no container. (evidence: run passed all 13 steps; a force-stopped app failed at session with no container, at 57035a8)
- [x] 4.2 Add `reliability` and `all --record`, and commit the evidence of a recorded run. Outcome: 3 boots with 5 runs each are recorded, and `harness.py check` passes on the committed files. (evidence: `harness.py check` PASS on the recorded files at fa8dd51)

## 5. Report

- [x] 5.1 Write `spikes/otp-27/README.md` with reproduction steps for a second machine and the real and emulated layers. Outcome: the steps, followed from an empty cache, give a passing run. (evidence: unit tests OK, README followed on a fresh cache to run: PASS)
- [x] 5.2 Write `docs/otp-27-virtual-ble-harness.md`: results, layers, findings, limits, the Gate B and C classification and the recommendation by the rule. Outcome: every acceptance criterion of RFC section OTP-27 links to its evidence, and the test over the Gate B journeys passes. (evidence: unit tests OK, README followed on a fresh cache to run: PASS)

## 6. Repository checks

- [x] 6.1 Run the full checks. Outcome: the verify gate's `turn-end` level passes, and `git diff origin/master --stat` shows no file under `rust/`, `protocol/`, `android/`, `web-extension/` or `native-bridge/`. (evidence: verify gate turn-end passed, no product file changed since the merge base, at 0c6ddaf)

The documentation-site page of the new capability belongs to the archive commit, because it imports the specification that archive creates.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
