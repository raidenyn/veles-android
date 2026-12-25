## Why

Thirteen functions of the Android app score above the repository's cognitive complexity limit of 15, up to 31. They include the phone's session engine, the screens where people grant access and pair a computer, and the runner that proves the protocol scenarios. While they stay on the baseline list, they are hard to review and to change safely. This change pays off the Android app's part of the list.

## What Changes

- Split these functions within their files, with no behaviour change:

| Function | Score today | After |
|---|---|---|
| `Effects.observe` (test) | 31 | 0 |
| `SensitiveNotificationsCard` | 29 | 12 |
| `PhoneScenario.record` (test) | 28 | 4 |
| `VelesNavHost` | 25 | 0 |
| `SharingInteropPhysicalTest.holdObservedPeripheral` (device test) | 24 | 5 |
| `PairingDebugContent` (debug build) | 21 | 12 |
| `HandlerChainReloader.start` | 21 | 9 |
| `ConnectionsRoute` | 18 | 13 |
| `PhoneSessionEngine.sealApplication` | 18 | 13 |
| `PairingInstrumentedTest.separateConformanceLibraryMatchesEveryFrozenPairingVector` (device test) | 17 | 4 |
| `SharingFeasibilityTest.holdSyntheticPeripheralForWindowsCentral` (device test) | 17 | 8 |
| `CompanionAssociationService.associate` | 17 | 1 |
| `PhoneSessionEngine.deliver` | 16 | 15 |

- Remove the 13 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: 7 files with shipped or debug code and 4 test files under `android/app/src/`.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to an API, the wire protocol, a dependency, a permission, a text or stored data.
