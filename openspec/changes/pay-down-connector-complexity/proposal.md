## Why

Fifteen functions of the browser extension's connector score above the repository's cognitive complexity limit of 15, up to 76. They check every message of the native host, own the phone sessions and build the page. A missed branch there can accept a wrong message, drop a one-time code or show a wrong state. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files, with no behaviour change:

| Function | Score today | After |
|---|---|---|
| `validateError` | 76 | 14 |
| `buildViewModel` | 49 | 6 |
| `validateRequestFields` (becomes `validRequestFields`, returns a boolean) | 36 | under 11 |
| `NativeConnectorPort.handleMessage` | 35 | 13 |
| `SessionManager.apply` | 34 | 8 |
| `ConnectorState.apply` | 34 | under 11 |
| `gateNativePort.pump` | 31 | 15 |
| `validateScanState` | 30 | 12 |
| `ConnectorController.handleEvent` | 27 | 9 |
| `validApiOffer` | 23 | 2 |
| `validateInbound` | 23 | 6 |
| `SessionManager.constructor.this.verifier` | 23 | 8 |
| `ConnectorState.applyDeviceFound` | 21 | 8 |
| `NativeConnectorPort.startRequest` | 19 | 10 |
| `bootstrapOwnedConnector` | 17 | 13 |

- Add unit tests for branches that move and have no direct test today.
- Remove the fifteen entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: `web-extension/src/connector.ts` and `protocol.ts`, `port.ts`, `state.ts`, `controller.ts`, `lifecycle.ts`, `sessions.ts` and `view-model.ts` in `web-extension/src/connector/`, and five test files in `web-extension/test/connector/`.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to the envelope, the wire protocol, a dependency, a permission or stored data.
