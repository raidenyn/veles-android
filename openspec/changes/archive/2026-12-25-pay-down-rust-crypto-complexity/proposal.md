## Why

Three functions of the shared Rust crypto core score above the repository's cognitive complexity limit of 15. The worst, `Registry.dispatch_at` (26), is the one entry point through which the Android app and the browser extension run every pairing command. A missed branch there can keep a secret alive or accept a command too late. While it stays on the baseline list, it is hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files, with no behaviour change:

| Function | Score today | After |
|---|---|---|
| `Registry.dispatch_at` | 26 | under 11 |
| `decode_base64` (test) | 19 | under 11 |
| `frozen_rfc_and_veles_vectors_match_real_core` (test) | 17 | under 11 |

- Add five unit tests for dispatcher branches that move and that no test pinned.
- Remove the three entries from `verify/complexity/baseline.tsv` with the update command. `rust/` then has none left.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: `src/api.rs`, `src/api_tests.rs`, `src/spake2_tests.rs` and `tests/protocol_fixtures.rs` in `rust/veles-crypto/`.
- Products: the JNI libraries of the Android app and the WASM file of the extension are built from the changed source.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to the command interface, the wire protocol, a dependency or a permission.
