## 1. Split the checks

- [x] 1.1 Split the three functions of `binary.mjs`; each function scores 15 or less, the contract checks give the base result and the three baseline entries are gone (evidence: `check.mjs` 181 tests and `cli.py check --full` at d6be46a)
- [x] 1.2 Split the nine functions of `state.mjs`; each function scores 15 or less, the contract checks give the base result and the nine baseline entries are gone (evidence: `check.mjs` 181 tests and `cli.py check --full` at 9959daf)
- [x] 1.3 Split the eight functions of `envelope.mjs`; each function scores 15 or less, the contract checks give the base result and the eight baseline entries are gone (evidence: `check.mjs` 181 tests and `cli.py check --full` at 4d2e41e)
- [x] 1.4 Split the seven functions of `fixture.mjs`, `evidence.mjs` and `check.mjs`; each function scores 15 or less, the contract checks give the base result and the seven baseline entries are gone (evidence: `check.mjs` 181 tests and `cli.py check --full` at 95cb60b)
- [x] 1.5 Split the four functions of `crypto.mjs` and `oracle.py`; each function scores 15 or less, the contract checks give the base result and the four baseline entries are gone (evidence: `check.mjs` 181 tests and `cli.py check --full` at e9e73d5)

## 2. Split the tests

- [x] 2.1 Split the six functions of the five test files; each function scores 15 or less, no assertion is lost, the contract checks give the base result with 181 tests and the last six baseline entries are gone (evidence: `check.mjs` 181 tests and `cli.py check --full` at cb81c33)

## 3. Prove

- [x] 3.1 Run the full complexity check, the contract checks and the command lines of the oracle and the evidence inventory; all give the result that `plan.md` states (evidence: oracle and evidence command lines equal to the merge base, Python 3.8.20 oracle run, `cli.py check --full` at cb81c33)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
