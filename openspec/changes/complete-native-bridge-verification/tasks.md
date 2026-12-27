## 1. Host and evidence base

- [ ] 1.1 The bridge refuses `--parent-window` outside Windows and accepts it on Windows; tests cover both values on every platform and the binary on its own platform.
- [ ] 1.2 Every evidence file is written completely, never over another one, and read back; the recorded manifest is what Chrome reads. Tests cover short writes, a write of 0 bytes, a changed file and Windows line ends.
- [ ] 1.3 The source anchor works on this repository and binds links inside it; the two failing tests pass; bad links are refused.
- [ ] 1.4 Records hold aliases and keyed hashes instead of handles, labels, addresses, account and certificate names; a test searches a whole record for the raw values.
- [ ] 1.5 All host script tests run in CI.

## 2. Phone fixture

- [ ] 2.1 The live file of the fixture shows MTU, link counters and arrived writes for each peer; unit tests cover the counter beyond the event limit.
- [ ] 2.2 The fixture can end its links on command while it keeps running, and one phone can advertise another service; both work on a real phone.

## 3. Driver

- [ ] 3.1 The relay copies both directions unchanged and logs the last output, its end and the exit code; tests run it with the simulator driver on Linux.
- [ ] 3.2 The pipe tap, the launch kinds and the `PARTIAL` verdict work as design D7 says; a relay in a wrong case is refused.
- [ ] 3.3 The private configuration builds a rig with phones, capacity, write counter, link failure and the scan control; without it phone cases stay `BLOCKED`.
- [ ] 3.4 Pending requests are proven as design D6 says; an unproven one blocks the case.
- [ ] 3.5 The Windows monitor arms, controls, observes, judges and restores as design D8 says; loss, an unresolved request and a left-over state block.
- [ ] 3.6 The macOS comparison gives only its own weaker word, and only where the case names the decision.
- [ ] 3.7 Window, endpoint and wrapper checks run while the bridge lives, each with a control.
- [ ] 3.8 Radio off and the held service can be made, read back and restored; native codes name their source.
- [ ] 3.9 The case list has the additions of design D12 and lost nothing.

## 4. Matrix and documents

- [ ] 4.1 The matrix check accepts `PASS`, `FAIL` and `EXCEPTION` only with their proof, runs in CI, and tests cover each refusal.
- [ ] 4.2 README, runbook, spec pages and the release message describe the new state.
  The two spec wrapper pages under `docs/dev/specs/` and their `docs.json` entries are added in the archive commit:
  the site check needs the specs in `openspec/specs/`.

## 5. Trial, review and frozen commit

- [ ] 5.1 One trial of each new part passes on the PC and on the Mac, and all changed settings are restored.
- [ ] 5.2 The branch is reviewed, the verify gate passes, and the commit under test is fixed and pushed.

## 6. Runs

- [ ] 6.1 Windows: the direct cases, ready, scanning, transfer and teardown have validated runs.
- [ ] 6.2 Windows: the four lifecycle cases and the per-phone failure have validated runs, the three abrupt ends each with and without the relay.
- [ ] 6.3 Windows: radio off and service held have validated runs; no adapter is recorded as an exception.
- [ ] 6.4 macOS: the direct cases, ready, scanning, transfer and teardown have validated runs.
- [ ] 6.5 macOS: the four lifecycle cases and the per-phone failure have validated runs, the three abrupt ends each with and without the relay.
- [ ] 6.6 macOS: radio off has a validated run; no adapter and service held are recorded as exceptions.

## 7. Ledger and decision

- [ ] 7.1 The ledger has one line for each item of the issue and platform; the two old Windows direct records are published after a privacy review; the evidence has checksums and holds no private value; failed runs are kept.
- [ ] 7.2 An agent that ran no case adjudicated the raw records; ledger and matrix agree with it, and the final matrix check passes.
- [ ] 7.3 The owner decided on the matrix, and the words are recorded; both computers and both phones are as before.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
