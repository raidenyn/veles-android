## Why

Eighteen Rust functions of the Native Messaging host score above the repository's cognitive complexity limit of 15, up to 41. The shipped ones parse every request of Chrome, admit every Bluetooth event, reassemble records and set up the Windows link. A missed branch there can accept a wrong request, lose a fragment or leave a link open. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files, with no behaviour change:

| Function | File in `native-bridge/host/` | Score today | After |
|---|---|---|---|
| `parse_request` | `src/protocol.rs` | 40 | 3 |
| `Shared.commit` | `src/ingress.rs` | 35 | 2 |
| `run_link` | `src/winrt.rs` | 22 | 11 |
| `prepare_scan` | `src/winrt.rs` | 20 | 14 |
| `set_up_link` | `src/winrt.rs` | 19 | 12 |
| `Reassembler.push` | `src/fragment.rs` | 18 | 13 |
| `AdmissionGate.apply` | `src/admission.rs` | 17 | 4 |
| `Core<B>.on_tick` | `src/core.rs` | 16 | 10 |
| `exceeds_nesting_limit` | `src/strict_json.rs` | 16 | 8 |
| `fragment_stream` | `tests/support/adversarial.rs` | 41 | 2 |
| `RefModel.push` | `tests/support/adversarial.rs` | 26 | 13 |
| `Model.backend` | `tests/support/adversarial.rs` | 16 | 14 |
| `multi_producer_contention_…` | `tests/ingress_contention.rs` | 27 | 11 |
| `overflowing_links_deliver_…` | `tests/ingress_contention.rs` | 16 | 9 |
| `committed_fragmentation_fixtures_…` | `tests/fragmentation.rs` | 24 | 4 |
| `concurrent_callbacks_racing_open_…` | `tests/admission.rs` | 16 | 13 |
| `concurrent_callbacks_on_one_gate_…` | `tests/admission.rs` | 16 | 12 |
| `main` | `fuzz/src/bin/smoke.rs` | 20 | 15 |

- Remove the eighteen entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: seven source files, four test files and the smoke driver of `native-bridge/host/`.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to the envelope, the wire protocol, a limit, a dependency or the installer.
