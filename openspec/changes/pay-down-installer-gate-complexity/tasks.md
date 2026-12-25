## 1. Split the scripts

- [ ] 1.1 Split the 19 functions of `correspondence.py`; each function scores 15 or less, the suites give the base result and the 19 baseline entries are gone
- [ ] 1.2 Split the nine stage functions of `release_gate.py`; each function scores 15 or less, the suites give the base result and the nine baseline entries are gone
- [ ] 1.3 Split the eight validation functions of `release_gate.py`; each function scores 15 or less, the suites give the base result and the eight baseline entries are gone

## 2. Split the tests

- [ ] 2.1 Split the four functions of `test_correspondence.py` and `test_release_gate.py`; each function scores 15 or less, no assertion is lost, the suites pass with 121 tests in `test_release_gate.py` and the four baseline entries are gone

## 3. Prove

- [ ] 3.1 Run the full complexity check, all script suites and the read-only commands of both scripts; all give the result that `plan.md` states
- [ ] 3.2 Run the comparator of the base commit and of this branch against real signatures from the MacBook; both give the same reports, recorded for the pull request, or the run is recorded as NOT RUN with the reason

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
