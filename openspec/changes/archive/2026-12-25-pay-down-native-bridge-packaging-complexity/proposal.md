## Why

Three functions of the Native Messaging packaging scaffold score above the repository's cognitive complexity limit of 15. The worst, `createTar` at 33, writes the macOS archive byte by byte, and the archive must be identical in every build. While these functions stay on the baseline list, they are hard to review and to change safely. This change takes the module off the list.

## What Changes

- Split these functions within their files, with no behaviour change:

| File | Function | Score today → after |
|---|---|---|
| `native-bridge/scripts/package.mjs` | `createTar` | 33 → under 11 |
| `native-bridge/test/archive-reader.ts` | `readTar` | 17 → 11 |
| `native-bridge/test/package-extraction.test.ts` | the test "pins fixed tar metadata and a fixed gzip header for cross-run determinism" | 16 → under 11 |

- Remove the three entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: one packaging script and two test files of `native-bridge/`. The archives and the refusal texts stay the same.
- Tooling data: `verify/complexity/baseline.tsv`.
