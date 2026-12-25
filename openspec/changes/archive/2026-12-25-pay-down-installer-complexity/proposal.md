## Why

Thirty-four Rust functions of the bridge installer score above the repository's cognitive complexity limit of 15, up to 37. The shipped ones install, repair, roll back and remove the native host, prove packages and recover from a crash. A missed branch there can delete a file of the user, accept a wrong package or leave a half-installed host. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files, with no behaviour change:

| Function | File in `native-bridge/installer/` | Score today | After |
|---|---|---|---|
| `run` | `src/cleanup.rs` | 29 | 3 |
| `parse_request` | `src/cleanup.rs` | 20 | 6 |
| `MacosChannel.parent_state` | `src/cleanup/native.rs` | 18 | 14 |
| `verify_correspondence` | `src/inventory.rs` | 17 | 7 |
| `verify_closed_payload_tree` | `src/platform.rs` | 34 | 15 |
| `ValidatedPath.build` | `src/platform.rs` | 31 | 7 |
| `owned_image_names` | `src/platform.rs` | 23 | 5 |
| `walk_carrier` | `src/platform.rs` | 17 | 11 |
| `copy_carrier_tree` | `src/platform/macos.rs` | 34 | 8 |
| `MacosPlatform.write_durable` | `src/platform/macos.rs` | 16 | 14 |
| `native_ensure_layout` | `src/platform/native.rs` | 25 | 2 |
| `open_walked` (Windows) | `src/platform/native/anchor.rs` | 17 | at most 10 |
| `ResourceReader.walk` | `src/platform/pe.rs` | 27 | 12 |
| `anchored_open_below` | `src/platform/windows.rs` | 21 | 5 |
| `validate_private_directory_handle` | `src/platform/windows.rs` | 20 | 11 |
| `WindowsPlatform.install_carrier` | `src/platform/windows.rs` | 16 | at most 10 |
| `uninstall` | `src/operations.rs` | 37 | 14 |
| `RepairPlan.prepare` | `src/operations.rs` | 22 | 12 |
| `maintenance_repair_source` | `src/operations.rs` | 17 | 12 |
| `inspect` | `src/operations.rs` | 16 | 15 |
| `authenticate_for_completion` | `src/transaction.rs` | 33 | 10 |
| `maintenance_plan` | `src/transaction.rs` | 30 | 5 |
| `retained_claims` | `src/transaction.rs` | 25 | 14 |
| `Plan.prepare` | `src/transaction.rs` | 23 | 12 |
| `restore_maintenance_preimages` | `src/transaction.rs` | 22 | 14 |
| `activate_retained` | `src/transaction.rs` | 18 | 11 |
| `an_edited_operation_tag_…` | `tests/operations.rs` | 32 | 12 |
| `releases_sharing_a_payload_…` | `tests/operations.rs` | 30 | 15 |
| `a_rollback_target_cannot_…` | `tests/operations.rs` | 29 | 10 |
| `a_denial_only_…` | `tests/operations.rs` | 28 | 12 |
| `recovery_of_an_interrupted_rollback_…` | `tests/operations.rs` | 23 | 7 |
| `a_receipt_edited_to_hide_…` | `tests/operations.rs` | 21 | 13 |
| `a_journal_and_receipt_…` | `tests/operations.rs` | 18 | 10 |
| `crash_before_every_platform_mutation` | `tests/transaction.rs` | 25 | 11 |

- Remove the 34 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: eleven source files and two test files of `native-bridge/installer/`.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to the command line, the report, a file format, a file location, the trust policy, a dependency or the NSIS and macOS frontends.
