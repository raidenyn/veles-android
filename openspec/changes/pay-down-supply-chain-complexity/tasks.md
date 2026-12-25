## 1. Split the checkers

- [x] 1.1 Split the nine functions of `check-cargo-build-scripts.mjs`, `check-npm-install-scripts.mjs`, `check-remote-code.mjs`, `check-vendored-patches.mjs` and `lib/checksum-manifest.mjs`; each function scores 15 or less, the tests of `verify/test/` pass and the nine baseline entries are gone (evidence: verify/test 119 pass, complexity check at cbac142)
- [x] 1.2 Split the four functions of `verify-sboms.mjs`; each function scores 15 or less, the tests of `verify/test/` pass and the four baseline entries are gone (evidence: verify/test 119 pass, complexity check at 19a5b28)

## 2. Split the tests

- [x] 2.1 Split the four functions of `test/workflow-contracts.test.mjs`; each function scores 15 or less, no assertion is lost, the tests of `verify/test/` pass and the four baseline entries are gone (evidence: verify/test 119 pass, 935 assert lines, complexity check at b69a971)

## 3. Prove

- [x] 3.1 Run the full complexity check and the tests, and run the five changed checkers on this repository with the code of the merge base and of this branch; both give the same output, reports and exit codes (evidence: complexity check, verify/test 119 pass, five checkers old and new: exit 0, equal reports at b69a971)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
