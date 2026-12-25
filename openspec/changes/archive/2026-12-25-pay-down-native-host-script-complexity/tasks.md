## 1. Split the acceptance tools

- [x] 1.1 Split the eleven functions of `validate-evidence.py`; each function scores 15 or less, the suites give the base result and the eleven baseline entries are gone (evidence: the six suites and `cli.py check --full` at 09f1e4d)
- [x] 1.2 Split the ten functions of `anchor.py`, `lifecycle.py`, `probes.py`, `registration.py`, `runner.py`, `lifecycle-driver.py` and `physical-matrix.py`; each function scores 15 or less, the suites give the base result and the ten baseline entries are gone (evidence: the six suites and `cli.py check --full` at 7bca608)
- [x] 1.3 Split the five functions of `rig.py`; each function scores 15 or less, the suites give the base result and the five baseline entries are gone (evidence: the six suites and `cli.py check --full` at ee6b443)

## 2. Split the tests

- [x] 2.1 Split the seven functions of `test_build_contract.py`, `test_evidence.py` and `test_rig.py`; each function scores 15 or less, no assertion changes, the suites give the base result and the seven baseline entries are gone (evidence: the six suites and `cli.py check --full` at 8bf74db)

## 3. Prove

- [x] 3.1 Run the full complexity check, the six suites and the read-only commands of the tools; all give the result that `plan.md` states (evidence: the check commands and the ten command comparisons at 8bf74db)
- [x] 3.2 Run the five suites and the real Bluetooth probe on the MacBook with the base commit and with this branch; both give the same result, recorded for the pull request (evidence: `device-run.md` at 8bf74db)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
