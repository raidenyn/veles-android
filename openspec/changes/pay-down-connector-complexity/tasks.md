## 1. Pin the behaviour

- [ ] 1.1 Add characterization tests for the envelope stages, the port refusals, the state outcomes, the gate and the view model; they pass on the code before the split

## 2. Split

- [ ] 2.1 Split `protocol.ts` and `port.ts`; each function scores 15 or less, the extension's tests pass and the seven baseline entries are gone
- [ ] 2.2 Split `state.ts`, `controller.ts`, `lifecycle.ts` and `sessions.ts`; each function scores 15 or less, the extension's tests pass and the six baseline entries are gone
- [ ] 2.3 Split `view-model.ts` and the bootstrap in `connector.ts`; each function scores 15 or less, the extension's tests pass and the two baseline entries are gone

## 3. Prove

- [ ] 3.1 Run the full complexity check, the extension's checks and the browser scripts; all pass, and `test-connector-browser.mjs` gets at least as far as on the base commit
- [ ] 3.2 Run the connector flow in Chrome on Windows with a real phone and record the results for the pull request

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
