## 1. Pin the behaviour

- [x] 1.1 Add characterization tests for the envelope stages, the port refusals, the state outcomes, the gate and the view model; they pass on the code before the split (evidence: 5 test files, 136 tests pass on the unsplit code at ce067bf)

## 2. Split

- [x] 2.1 Split `protocol.ts` and `port.ts`; each function scores 15 or less, the extension's tests pass and the seven baseline entries are gone (evidence: npm test, typecheck, lint, check --full at d358b62)
- [x] 2.2 Split `state.ts`, `controller.ts`, `lifecycle.ts` and `sessions.ts`; each function scores 15 or less, the extension's tests pass and the six baseline entries are gone (evidence: npm test, typecheck, lint, check --full at b537f31)
- [x] 2.3 Split `view-model.ts` and the bootstrap in `connector.ts`; each function scores 15 or less, the extension's tests pass and the two baseline entries are gone (evidence: npm test, typecheck, lint, check --full at 08a1a02)

## 3. Prove

- [x] 3.1 Run the full complexity check, the extension's checks and the browser scripts; all pass, and `test-connector-browser.mjs` gets at least as far as on the base commit (evidence: check --full, 1332 tests, test:bundle, package, test-browser and test-history-browser; test-connector-browser stops at the same two points as the base over 15 runs each, at 08a1a02)
- [x] 3.2 Run the connector flow in Chrome on Windows with a real phone and record the results for the pull request (evidence: the scenarios of plan.md Task 6 with a OnePlus 6T at 05f3563, device-run.md)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
