## 1. Host and evidence base

- [x] 1.1 The bridge refuses `--parent-window` outside Windows and accepts it on Windows; tests cover both values on every platform and the binary on its own platform. (evidence: native host tests in verify gate task-end at 08839bb2)
- [x] 1.2 Every evidence file is written completely, never over another one, and read back; the recorded manifest is what Chrome reads. Tests cover short writes, a write of 0 bytes, a changed file and Windows line ends. (evidence: script tests (871), verify gate task-end (test_files.py) at 08839bb2)
- [x] 1.3 The source anchor works on this repository and binds links inside it; the two failing tests pass; bad links are refused. (evidence: script tests (871), verify gate task-end (test_anchor.py) at 08839bb2)
- [x] 1.4 Records hold aliases and keyed hashes instead of handles, labels, addresses, account and certificate names; a test searches a whole record for the raw values. (evidence: script tests (871), verify gate task-end (test_redact.py) at 08839bb2)
- [x] 1.5 All host script tests run in CI. (evidence: the CI job runs unittest discover over the host scripts; script tests (871), verify gate task-end at 08839bb2)

## 2. Phone fixture

- [x] 2.1 The live file of the fixture shows MTU, link counters and arrived writes for each peer; unit tests cover the counter beyond the event limit. (evidence: fixture unit tests in verify gate task-end at 08839bb2)
- [x] 2.2 The fixture can end its links on command while it keeps running, and one phone can advertise another service; both work on a real phone. (evidence: per-phone-failure and scanning runs on the phones, matrix check --final, adjudicated runs at 08839bb2)

## 3. Driver

- [x] 3.1 The relay copies both directions unchanged and logs the last output, its end and the exit code; tests run it with the simulator driver on Linux. (evidence: script tests (871), verify gate task-end (test_relay.py) at 08839bb2)
- [x] 3.2 The pipe tap, the launch kinds and the `PARTIAL` verdict work as design D7 says; a relay in a wrong case is refused. (evidence: script tests (871), verify gate task-end (test_evidence.py, test_driver.py) at 08839bb2)
- [x] 3.3 The private configuration builds a rig with phones, capacity, write counter, link failure and the scan control; without it phone cases stay `BLOCKED`. (evidence: script tests (871), verify gate task-end (test_wiring.py) at 08839bb2)
- [x] 3.4 Pending requests are proven as design D6 says; an unproven one blocks the case. (evidence: script tests (871), verify gate task-end (test_rig.py) at 08839bb2)
- [x] 3.5 The Windows monitor arms, controls, observes, judges and restores as design D8 says; loss, an unresolved request and a left-over state block. (evidence: script tests (871), verify gate task-end (test_winaudit.py); Windows runs, matrix check --final, adjudicated runs at 08839bb2)
- [x] 3.6 The macOS comparison gives only its own weaker word, and only where the case names the decision. (evidence: script tests (871), verify gate task-end (test_macdiff.py); macOS runs, matrix check --final, adjudicated runs at 08839bb2)
- [x] 3.7 Window, endpoint and wrapper checks run while the bridge lives, each with a control. (evidence: script tests (871), verify gate task-end (test_driver.py) at 08839bb2)
- [x] 3.8 Radio off and the held service can be made, read back and restored; native codes name their source. (evidence: script tests (871), verify gate task-end (test_conditions.py); radio-off and held-service runs at 08839bb2)
- [x] 3.9 The case list has the additions of design D12 and lost nothing. (evidence: script tests (871), verify gate task-end (test_all_cases.py) at 08839bb2)

## 4. Matrix and documents

- [x] 4.1 The matrix check accepts `PASS`, `FAIL` and `EXCEPTION` only with their proof, runs in CI, and tests cover each refusal. (evidence: script tests (871), verify gate task-end (test_evidence.py); matrix check --final, adjudicated runs at 08839bb2)
- [x] 4.2 README, runbook, spec pages and the release message describe the new state. (evidence: verify gate task-end (docs checks) at 08839bb2)
  The two spec wrapper pages under `docs/dev/specs/` and their `docs.json` entries are added in the archive commit:
  the site check needs the specs in `openspec/specs/`.

## 5. Trial, review and frozen commit

- [x] 5.1 One trial of each new part passes on the PC and on the Mac, and all changed settings are restored. (evidence: trial runs listed in earlier-runs.md; devices restored at 08839bb2)
- [x] 5.2 The branch is reviewed, the verify gate passes, and the commit under test is fixed and pushed. (evidence: reviews in the ledger; verify gate task-end; pushed at 08839bb2)

## 6. Runs

- [x] 6.1 Windows: the direct cases, ready, scanning, transfer and teardown have validated runs. (evidence: matrix check --final, adjudicated runs at 08839bb2)
- [x] 6.2 Windows: the four lifecycle cases and the per-phone failure have validated runs, the three abrupt ends each with and without the relay. (evidence: matrix check --final, adjudicated runs at 08839bb2)
- [x] 6.3 Windows: radio off and service held have validated runs; no adapter is recorded as an exception. (evidence: matrix check --final, adjudicated runs at 08839bb2)
- [x] 6.4 macOS: the direct cases, ready, scanning, transfer and teardown have validated runs. (evidence: matrix check --final, adjudicated runs at 08839bb2)
- [x] 6.5 macOS: the four lifecycle cases and the per-phone failure have validated runs, the three abrupt ends each with and without the relay. (evidence: matrix check --final, adjudicated runs at 08839bb2)
- [x] 6.6 macOS: radio off has a validated run; no adapter and service held are recorded as exceptions. (evidence: matrix check --final, adjudicated runs at 08839bb2)

## 7. Ledger and decision

- [x] 7.1 The ledger has one line for each item of the issue and platform; the two old Windows direct records are published after a privacy review; the evidence has checksums and holds no private value; failed runs are kept. (evidence: ledger.md, retained/README.md, SHA256SUMS, leak scan pass at 08839bb2)
- [x] 7.2 An agent that ran no case adjudicated the raw records; ledger and matrix agree with it, and the final matrix check passes. (evidence: adjudication.md, adjudication-rerun.md; matrix check --final, adjudicated runs at 08839bb2)
- [x] 7.3 The owner decided on the matrix, and the words are recorded; both computers and both phones are as before. (evidence: owner's words in matrix.json and brainstorm.md; restored phone APK hashes checked, PC and Mac work folders removed at 08839bb2)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
