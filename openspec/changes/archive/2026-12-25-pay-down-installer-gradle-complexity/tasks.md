## 1. Split

- [x] 1.1 Split `registerInstallerProducer` in `build.gradle.kts` and let `test_build_contract.py` follow; each function scores 15 or less, the contract tests pass, the comparison finds old and new equal on all three systems, and the baseline entry is gone (evidence: 583 installer script tests, compare-graph equal on three systems, complexity check --full at 14e7187)

## 2. Prove

- [x] 2.1 Run the full complexity check, all installer script tests and the comparison on the committed code; all give the result that `plan.md` states (evidence: complexity check --full, 583 installer script tests, compare-graph equal, verify gate task-end at 8284133)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
