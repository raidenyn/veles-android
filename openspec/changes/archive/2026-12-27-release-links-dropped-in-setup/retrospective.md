# Retrospective

## Wins
- The cause and the callbacks were measured before the design, so the fix worked on the first device run (`after/sub1`, `after/sub2`, `after/crash1`).
- The fresh reviewer found a supply-chain check that would have failed in CI.

## Misses
- A last import fix in the vendored `bluest` came after its patch records were made, and the records were not made again (fixed in 21ee3b5).
- The first Mac build failed: the vendored `DeviceId` constructor is visible only inside `corebluetooth`. Only a macOS build shows this.

## Plan deviations
- None in scope. The Chrome run needed a Chrome for Testing download, because no copy was left on the Mac.

## Skill and workflow compliance
- TDD for the ledger and release; the vendored observers and the adapter are proved by the Mac build and the device runs.

## Surprises
- After sharing was turned on again the phone came back under a new address, so the Chrome run does not show a second connect to the same address.

## Promote candidates
- `tooling.verify-tests` in `scripts/verify-commands.json` should take the vendored folders and `verify/check-vendored-patches.mjs` as input.
