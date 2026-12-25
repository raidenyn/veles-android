## 1. Split

- [x] 1.1 Split `createTar` in `package.mjs`; each function scores 15 or less, the `native-bridge` tests pass unchanged, old and new code write equal archives, and the baseline entry is gone (evidence: native-bridge 90 tests, both comparisons, complexity check --full at b40678e)
- [x] 1.2 Split `readTar` and the metadata test; each function scores 15 or less, no assertion changes, old and new reader return equal entries, and the two baseline entries are gone (evidence: native-bridge 90 tests, both comparisons, the uid mutation fails, complexity check --full at 2de6ed5)

## 2. Prove

- [x] 2.1 Run the full complexity check, the format, lint, type and test checks of `native-bridge` and both comparisons on the final code; all give the result that `plan.md` states (evidence: format, lint, typecheck, 90 tests, both comparisons, complexity check --full, verify gate task-end at db7dee8)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
