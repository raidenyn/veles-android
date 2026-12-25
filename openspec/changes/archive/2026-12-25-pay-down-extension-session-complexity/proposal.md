## Why

Twenty functions of the browser extension outside its connector score above the repository's cognitive complexity limit of 15, up to 53. Ten are shipped code that pairs a phone, checks its signature, opens the session and guards the stored trust. A missed branch there can keep a key in memory, delete a pairing or accept a record too late. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files, with no behaviour change:

| Function | Score today | After |
|---|---|---|
| `PairingLink.receive.then(callback)` (becomes `process`) | 35 | under 11 |
| `PairingLink.start` | 31 | 12 |
| `ClientSessionEngine.#deliver` | 29 | 11 |
| `requireBody` | 28 | 10 |
| `ChromeTrustRepository.update.lock(callback)` | 28 | 11 |
| `ClientSessionEngine.#onPhoneConfirm` | 27 | 11 |
| `ClientSessionEngine.#onPhoneSignature` | 26 | 12 |
| `ClientSessionEngine.#authenticate` | 19 | 13 |
| `ClientSessionEngine.#onProtectedRecord` | 18 | 10 |
| `SessionActivation.handle` | 16 | 11 |

- Split the ten test functions of the list in the same way; every assertion stays.
- Add 15 unit tests for branches that move and that no test pinned.
- Remove the twenty entries from `verify/complexity/baseline.tsv` with the update command. The extension then has none left.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: `link.ts` and `activation.ts` in `web-extension/src/pairing/`, `engine.ts` and `record.ts` in `web-extension/src/session/`, `web-extension/src/trust/repository.ts`, and fourteen test files in `web-extension/test/`.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to the wire protocol, stored data, a dependency or a permission.
