## 1. Frame

- [x] 1.1 Account for `spikes/` in `.github/components.json` (`complexity` node only), with tests in `scripts/tests/test_components.py` and the path list in `docs/ci.md` if it names one. Outcome: a `spikes/` file selects exactly `complexity` and is accounted for. (evidence: scripts.tests.test_components and components.py check at aaa7467)
- [x] 1.2 Add the pure driver modules with unit tests: pins, result lines, expected vector ids, SPAKE2 and BLE verdicts, timing model, evidence normalisation. Outcome: `python3 -m unittest discover` in `spikes/otp-26` passes, including a failing case for every verdict rule in `design.md`. (evidence: unittest discover, 33 tests, at a3d8dc0)

## 2. Host legs

- [x] 2.1 Add the `core` crate: vectors, client timing, counting allocator, result lines. Outcome: `cargo test` on the host passes and covers all 13 SPAKE2 fixtures. (evidence: cargo test 6 tests over 13 fixtures, clippy clean, at 47af7df)
- [x] 2.2 Add `pins.json`, the container and the `setup` command. Outcome: `setup` succeeds from an empty cache, and a wrong SHA-256 or a missing or different tool exits 2. (evidence: harness.py all from an empty cache exit 0, pin unit tests, at a590b58)
- [x] 2.3 Add the ESP-IDF `linux` application and the `linux` command. Outcome: `harness.py linux` passes the verdict. (evidence: harness.py linux PASS at f19739a)
- [x] 2.4 Add the Bumble round trip and the `ble` command. Outcome: `harness.py ble` passes with all nine steps traced. (evidence: harness.py ble PASS, nine steps, at f19739a)

## 3. ESP32-S3 legs

- [x] 3.1 Add the firmware with the central routine, the committed lockfile and the `qemu` feature, and the `firmware` command. Outcome: both variants build with `--locked`, and both images are saved. (evidence: harness.py firmware PASS, both variants --locked, at 6ea9864)
- [x] 3.2 Add the `qemu` command. Outcome: the `qemu` variant passes the verdict with instruction counts, heap and stack; the plain image's behaviour and the controller start are recorded. (evidence: harness.py qemu PASS, controller panic recorded, at 6ea9864)

## 4. Evidence and report

- [x] 4.1 Add `all`, `--record` and `check`, run the whole harness from an empty cache, and commit the evidence. Outcome: `harness.py check` passes on the committed files and fails after a log is altered. (evidence: harness.py check PASS, alteration tests, at a590b58)
- [x] 4.2 Write `spikes/otp-26/README.md` with reproduction steps for a second machine and the list of real and emulated layers. Outcome: the steps match the commands that produced the evidence. (evidence: commands match the recorded run harness.py all --record, at f8c0343)
- [x] 4.3 Write `docs/otp-26-watch-feasibility.md`: results, pins, friction, API gaps, board-support survey with an estimate per part, limits, and the GO or NO-GO by the rule in `design.md`. Outcome: every acceptance criterion of RFC section OTP-26 is answered with a link to its evidence. (evidence: each acceptance criterion linked, figures match summary.json, at f8c0343)

## 5. Repository checks

- [x] 5.1 Run the full checks. Outcome: the verify gate's `turn-end` level passes, `git diff origin/master --stat` shows no file under `rust/`, `protocol/`, `android/`, `web-extension/` or `native-bridge/`. (evidence: repository checks, 78 harness tests, firmware fmt and clippy, and the turn-end level passed; product diff empty, at 99be591)

The documentation-site page of the new capability belongs to the archive commit, because it imports the specification that archive creates.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
