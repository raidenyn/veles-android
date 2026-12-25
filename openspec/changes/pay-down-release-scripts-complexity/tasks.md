## 1. Split the small scripts

- [x] 1.1 Split the six functions of `components.py`, `last_green.py` and `check-mac-comparisons.mjs`; each function scores 15 or less, the script tests give the base result and the six baseline entries are gone (evidence: checks of plan.md, 468 tests and 11 guard tests at 62aa824)
- [x] 1.2 Split the five functions of `release_plan.py`, `release_assets.py` and `release_ready.py`; each function scores 15 or less, the script tests give the base result and the five baseline entries are gone (evidence: checks of plan.md, 468 tests at 84da26a)

## 2. Split the verifier

- [x] 2.1 Split the eight functions of `verify.py` that load the table, build the plan and check the tools; each function scores 15 or less, the script tests give the base result and the eight baseline entries are gone (evidence: checks of plan.md, 468 tests at fee1edd)
- [x] 2.2 Split the ten functions of `verify.py` that run the gate, remember passes and write the report, `main` included; each function scores 15 or less, the script tests give the base result and the last baseline entries of `scripts/` are gone (evidence: checks of plan.md, 468 tests, no scripts/ baseline entry at d40bb4e)

## 3. Prove

- [x] 3.1 Run the full complexity check, the script tests on the current Python and on 3.8, and the plan listing of old and new code; all give the result that `plan.md` states (evidence: full complexity check, 468 tests on the current Python and 3.8, identical --list --branch of old and new code at d40bb4e)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
