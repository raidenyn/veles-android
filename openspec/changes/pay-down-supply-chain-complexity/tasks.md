## 1. Split the checkers

- [ ] 1.1 Split the nine functions of `check-cargo-build-scripts.mjs`, `check-npm-install-scripts.mjs`, `check-remote-code.mjs`, `check-vendored-patches.mjs` and `lib/checksum-manifest.mjs`; each function scores 15 or less, the tests of `verify/test/` pass and the nine baseline entries are gone
- [ ] 1.2 Split the four functions of `verify-sboms.mjs`; each function scores 15 or less, the tests of `verify/test/` pass and the four baseline entries are gone

## 2. Split the tests

- [ ] 2.1 Split the four functions of `test/workflow-contracts.test.mjs`; each function scores 15 or less, no assertion is lost, the tests of `verify/test/` pass and the four baseline entries are gone

## 3. Prove

- [ ] 3.1 Run the full complexity check and the tests, and run the five changed checkers on this repository with the code of the merge base and of this branch; both give the same output, reports and exit codes

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
