## 1. Pin the behaviour

- [x] 1.1 Add characterization tests for the link, the activation handler, the session engine, the record bodies and the trust store; they pass on the code before the split (evidence: npm test, typecheck, lint, format:check at 12329c3)

## 2. Split the shipped code

- [x] 2.1 Split `link.ts` and `activation.ts`; each function scores 15 or less, the extension's tests pass and the three baseline entries are gone (evidence: npm test, typecheck, lint, format:check, complexity check --full at 0711314)
- [x] 2.2 Split `engine.ts` and `record.ts`; each function scores 15 or less, the extension's tests pass and the six baseline entries are gone (evidence: npm test, typecheck, lint, format:check, complexity check --full at d2c2aa0)
- [x] 2.3 Split `repository.ts`; each function scores 15 or less, the extension's tests pass and the baseline entry is gone (evidence: npm test, typecheck, lint, format:check, complexity check --full at b5b6742)

## 3. Split the tests

- [x] 3.1 Split the ten listed test functions; the same number of tests passes and the ten baseline entries are gone (evidence: npm test, typecheck, lint, format:check, complexity check --full at 3dfaef2)

## 4. Prove

- [x] 4.1 Run the full complexity check, the extension's checks, the Kotlin loopback and the browser scripts; all pass (evidence: complexity check --full, npm checks, build, test:bundle, package and sessionLoopbackCheck pass; test-browser and test-history-browser pass; test-connector-browser fails after its BLOCKED line, as plan.md Task 6 expects, at 3dfaef2)
- [x] 4.2 Run the pairing, reconnect and removal flow in Chrome on Windows with a real phone and record the results for the pull request (evidence: device-run.md at c32afc8)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
