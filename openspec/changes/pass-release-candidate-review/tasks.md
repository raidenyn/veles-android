Each fix starts with a test that fails without it. "Suite" means the tests of the touched node. Ids are those of `brainstorm.md`.

## 1. Gate D record

- [x] 1.1 Take the shared validator out of the Gate C check (`docs/checks/evidence_matrix.py`); the Gate C tests pass without a change of their expectations. (evidence: docs/checks unit tests and check_gate_d_matrix.py at 7147a5af)
- [x] 1.2 Add the Gate D validator, `docs/gate-d/matrix.json` with every required row (`NOT RUN` with a reason where nothing is shown yet, both decisions `OPEN`) and `docs/gate-d/decisions.md`, and map each of the 38 Gate B rows; the validator passes and its tests cover each scenario of the specs `gate-d-evidence-matrix` and `gate-b-evidence-matrix`. (evidence: docs/checks unit tests and check_gate_d_matrix.py at 7147a5af)
- [x] 1.3 Move the five reports from this folder's `review-round-1/` to `docs/evidence/gate-d/review/round-1/` with `SHA256SUMS`, and write `docs/gate-d/findings.json` with all 31 findings (accepted and rejected ones `open` until the second round, the owner's ones `owner`, the review rows `FAIL`); the validator passes. (evidence: docs/checks unit tests and check_gate_d_matrix.py at 7147a5af)
- [x] 1.4 Add `scripts/open_gates.py` with tests for open, accepted and damaged records. (evidence: docs/checks unit tests and check_gate_d_matrix.py at 7147a5af)
- [x] 1.5 Add `docs/checks/pairing_benchmark.py` with tests for a slow, a short and a good record. (evidence: docs/checks unit tests and check_gate_d_matrix.py at 7147a5af)

## 2. Extension

- [x] 2.1 PRIV-07, PRIV-08: the clipboard test and its worker route exist only in the development build; the content script is gone; the browser tests of isolation use their own script. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)
- [x] 2.2 PRIV-01: build for the production channel without an id, `package:release` with the ZIP comparison, and the bundle check for debug code, permissions, CSP and network use; `build-web-extension.yml` packages with it and the contract tests fail on the development command. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)
- [x] 2.3 PRIV-05: a waiting automatic copy ends with its event; tests cover expiry, removal, two phones and a request without id or end time. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)
- [x] 2.4 PROTO-01: a full trust store refuses one phone and leaves the rest working. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)
- [x] 2.5 HOST-05: a late error passes the normal checks; a message of an earlier port is ignored. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)
- [x] 2.6 PROTO-02 in Chrome: the command with the code and each core response are zeroed on success and on failure. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)
- [x] 2.7 The packaged production extension runs in Chrome with a simulated host that also speaks API 2, and with one that speaks only API 2; the second shows the update text and connects no phone. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)
- [x] 2.8 Chrome Web Store texts in `docs/user/` or `docs/dev/` with a test that compares their permissions with the manifest. (evidence: web-extension npm test, test:bundle, test:browser and package:release at 7147a5af)

## 3. Android

- [x] 3.1 PROTO-02 in Kotlin: the original core responses and the code buffer are zeroed on success and on failure. (evidence: :app:testDebugUnitTest, lint, detekt, spotless at 7147a5af)
- [x] 3.2 CRYPTO-01: one admission for the process, connection ids unique for the process, and the saved record of charged attempts; tests cover a restart of sharing, a new process, another boot, a failed write and a damaged file. (evidence: :app:testDebugUnitTest, lint, detekt, spotless at 7147a5af)
- [x] 3.3 PROTO-03: the window closes by itself at its deadline; tests use the injected clock and a virtual scheduler. (evidence: :app:testDebugUnitTest, lint, detekt, spotless at 7147a5af)
- [x] 3.4 PRIV-02: the Test screen keeps its text in memory, and the old store is deleted at the first start. (evidence: :app:testDebugUnitTest, lint, detekt, spotless at 7147a5af)
- [x] 3.5 PRIV-04: the Veles notification takes over a stricter visibility, also after a copy. (evidence: :app:testDebugUnitTest, lint, detekt, spotless at 7147a5af)
- [x] 3.6 PRIV-09: the widget libraries and three permissions are gone from the merged release manifest. (evidence: :app:testDebugUnitTest, lint, detekt, spotless at 7147a5af)

## 4. Pairing benchmark

- [x] 4.1 Add the instrumented benchmark for the phone and `web-extension/scripts/benchmark-pairing.mjs` for Chrome; both write the record that 1.5 judges, and neither runs in the normal suites. (evidence: test_pairing_benchmark.py and benchmark compile at 7147a5af)

## 5. Native host

- [x] 5.1 HOST-02: one failure signal per link, in the portable `FailLatch`; a portable trace shows the bound and that another link goes on. (evidence: native-bridge/host cargo test and clippy for three targets at 7147a5af)
- [x] 5.2 HOST-03: the connect result comes from the ledger; portable tests cover many discoveries, `radio_off`, the end of the link, and a cancelled wait; the vendored patch, its diff and manifest agree. (evidence: native-bridge/host cargo test and clippy for three targets at 7147a5af)
- [x] 5.3 HOST-04: the ledger is empty after more than 1000 released devices, and keeps a newer connect. (evidence: native-bridge/host cargo test and clippy for three targets at 7147a5af)

## 6. Installer

- [x] 6.1 INST-01: the staged version is verified before the maintenance program is published; a test changes the package after the first check. (evidence: installer cargo test, clippy and Python suites at 7147a5af)
- [x] 6.2 INST-03: the two halves of the Windows registration are inspected, repaired and removed separately; portable tests cover each half with and without a receipt, and a Windows test covers the registry. (evidence: installer cargo test, clippy and Python suites at 7147a5af)
- [x] 6.3 INST-05: on macOS every folder down to the registration folder is checked for a link, for writing, reading and removing. (evidence: installer cargo test, clippy and Python suites at 7147a5af)
- [x] 6.4 INST-09: a production package accepts only the alias `production`. (evidence: installer cargo test, clippy and Python suites at 7147a5af)

## 7. Release workflow and supply chain

- [x] 7.1 INST-02: `compare-builds` and the second tree in `verify-inputs`; `validate` refuses a bundle without the rebuild report. (evidence: installer, scripts and verify test suites at 7147a5af)
- [x] 7.2 INST-02: rebuild jobs in `publish-release.yml`, the inputs `isolated` and `retention-days`, readiness and the installer gate require both jobs; the contract suites cover them. (evidence: installer, scripts and verify test suites at 7147a5af)
- [x] 7.3 The workflow `compare-installer-builds.yml` with its contract test. (evidence: installer, scripts and verify test suites at 7147a5af)
- [x] 7.4 INST-07: the draft takes only the installers whose hashes the gate handed over. (evidence: installer, scripts and verify test suites at 7147a5af)
- [x] 7.5 INST-06 as decided: open gates in the release notes and in the job summary. (evidence: installer, scripts and verify test suites at 7147a5af)
- [x] 7.6 INST-08: build scripts are read from the checked archives, with three reviewed exceptions. (evidence: installer, scripts and verify test suites at 7147a5af)
- [x] 7.7 INST-11, INST-12: the full hook set of npm packages, and the scopes of the remote-code check. (evidence: installer, scripts and verify test suites at 7147a5af)

## 8. Documents

- [x] 8.1 The three clarifications in `protocol/docs/veles-v1.md`, the two dated notes in the RFC, the traffic limit in `docs/user/privacy.mdx`, and the comment about `active_activation_pending` in `activation.ts`. (evidence: check_site.py, check_offline.py and docs/checks tests at 7147a5af)
- [x] 8.2 `docs/releasing.md`, `docs/ci.md`, `docs/reproducible-builds.md` (#233), `docs/otp-12-gate-b-runbook.md`, the installer and extension documents; the wider Purpose of `native-link-release`. (evidence: check_site.py, check_offline.py and docs/checks tests at 7147a5af)

The pages in `docs/dev/specs/` and the entries in `docs.json` for the new capabilities go into the commit that archives this change, together with the synced specs: the site check refuses a page whose spec does not exist yet.

## 9. Checks, devices and second review

- [x] 9.1 The `turn-end` and `task-end` levels of the verify gate pass on the committed tree. (evidence: verify gate task-end, which runs turn-end, at 8ffc9673)
- [x] 9.2 The smoke and affected device cases pass on Windows and on macOS with both phones, the packaged production extension works with the real host on both, and the debug installers install, repair and uninstall on both computers; the record is in `docs/evidence/device-runs/`. (evidence: docs/evidence/device-runs/release-candidate-review.md, repeats at 4fbc7085)
- [x] 9.3 The pairing benchmark ran on OnePlus 6T, NE2215, Chrome on the PC and Chrome on the Mac, and each record is judged. (evidence: docs/checks/pairing_benchmark.py on the records of docs/evidence/gate-d/benchmark at 1c08811f)
- [x] 9.4 The follow-up issues exist: the signed candidate with both decisions (it blocks the documentation task), and real certificates. The first lists every acceptance item of this task's issue that this change does not meet: the review of the signed packages by digest, the hygiene and recovery runs on both systems, the non-admin account matrix with the covered platforms and accounts, the signed installer steps with their authorization prompts, the evidence fields for each physical verdict, the Gate B cases without evidence, and what to do with the public release 2026.11.10. (evidence: issues #280 and #281 at c5e49ed8)
- [x] 9.5 The branch is pushed, the draft pull request exists, and its comparison run of the installer inputs passed for both platforms after the owner's approval. A fix made here repeats the comparison. (evidence: comparison run 52831952524 at 81275d30; installer inputs unchanged up to c5e49ed8)
- [x] 9.6 All five parts are reviewed again at one commit, by the reviewers of design D12; each finding of round 1 has its final outcome, and no finding is open. A fix made here repeats 9.1 and the device cases, installer runs, benchmark or comparison run whose code it touches. (evidence: docs/gate-d/findings.json and review rounds 2 to 12 at c111ec7a)
- [x] 9.8 The Android release dependencies have a software bill of materials and pass the licence policy in the supply-chain run (design D13). (evidence: CI supply-chain / build and tooling / unit-tests at c5e49ed8)
- [x] 9.9 CI checks the release native libraries, the absence of a network client in the host and the installer, and the store texts (design D13). (evidence: CI android / release-hook-guard, supply-chain / build and web-extension / unit-tests at c5e49ed8)
- [x] 9.7 Every matrix row that this change can show has its proof; the rest says `NOT RUN` with the follow-up issue; both decisions are `OPEN`; the validator passes. (evidence: check_gate_d_matrix.py at c5e49ed8)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
