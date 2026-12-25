## Why

Thirty-seven functions of the protocol checks, their oracle and their tests score above the repository's cognitive complexity limit of 15, up to 225. These checks decide whether the protocol contract and its shared fixtures are consistent, and every endpoint is tested against those fixtures. A missed branch there can let a wrong fixture or a wrong trace pass. While the functions stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files in `protocol/`, with no behaviour change:

| File | Functions (score today → after) |
|---|---|
| `checks/binary.mjs` | `readField` 58 → 2, `reassembleTransaction` 58 → 11, `validateBinary` 29 → 9 |
| `checks/state.mjs`, descriptor | `validateDescriptor` 140 → 9, its `checkLimits` 25 → below 11 |
| `checks/state.mjs`, traces | `evaluateGuards` 175 → below 11, `applyTransition` 140 → 6, `runResourceTrace` 83 → 15, `applyStepToInstance` 62 → 8, `runTrace` 44 → 7, `validateTraceShape` callback 42 → below 11, `applyPersistedState` 29 → 8 |
| `checks/envelope.mjs` | `traceAccept` 225 → 3, `dispatchPost` 54 → 9, `validateEnvelope` 35 → 7, `validateEvent` 29 → 3, `feed` 27 → 14, `emit` 25 → 13, `deviceFound` 24 → 11, `decodeBase64Bytes` 20 → 8 |
| `checks/fixture.mjs` | `checkFixture` 90 → 6, `buildKeyMap` 31 → 2, `checkFieldTree` 19 → 4, `scanString` 19 → 8 |
| `checks/evidence.mjs` | `extractTests` 43 → 3, `namedCheckMap` 19 → 4 |
| `checks/check.mjs` | `validateManifestEvidence` 21 → 6 |
| `checks/crypto.mjs` | `checkNegative` 75 → 4, `verifyCryptoFixtures` 36 → 6 |
| `tools/crosscheck-vectors/oracle.py` | `check_negative` 77 → 1, `main` 43 → 8 |
| `checks/contract.test.mjs` | the fragmentation fixture test 27 → 5, the `OTP2-GAT-010` boundary test 24 → 10 |
| `checks/bridge.test.mjs` | `driveAndAssertTrace` 19 → 13 |
| `checks/gate-b-journeys.test.mjs`, `checks/gate-b-matrix-journeys.test.mjs`, `checks/state.test.mjs` | `schemaFailures` callback 52, `citationFailures` callback 16 and `walk` 16, each → below 11 |

- Remove the 37 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: seven check modules, five test files and the Python oracle of `protocol/`. All are test-only; no product code imports them. The contract files in `protocol/v1/` and `protocol/docs/` do not change.
- Tooling data: `verify/complexity/baseline.tsv`.
