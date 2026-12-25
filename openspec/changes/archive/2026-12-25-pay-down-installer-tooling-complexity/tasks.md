## 1. Split the scripts

- [x] 1.1 Split the six functions of `evidence.py` and the four of `release_config.py`; each function scores 15 or less, the suites give the base result and the ten baseline entries are gone (evidence: 14 suites and complexity check --full at c261135)
- [x] 1.2 Split the seven functions of `package_inputs.py`; each function scores 15 or less, the suites give the base result and the seven baseline entries are gone (evidence: 14 suites and complexity check --full at ac3668b)
- [x] 1.3 Split the four functions of `assemble_unsigned.py`, the two of `development.py` and the two of `nsis_model.py`; each function scores 15 or less, the suites give the base result and the eight baseline entries are gone (evidence: 14 suites and complexity check --full at 6934c6f)

## 2. Split the tests

- [x] 2.1 Split the six functions of `test_build_contract.py`, `test_evidence.py`, `test_macos_package.py` and `test_windows_package.py`; each function scores 15 or less, no check or message is lost, the suites give the base result and the six baseline entries are gone (evidence: 14 suites and complexity check --full at da7767a)

## 3. Prove

- [x] 3.1 Run the full complexity check, all script suites and the read-only commands of the scripts; all give the result that `plan.md` states (evidence: check commands and command-line comparison at da7767a)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
