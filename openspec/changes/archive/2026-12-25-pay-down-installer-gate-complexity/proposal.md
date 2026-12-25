## Why

Forty Python functions of the installer's release gate, its signed-content comparator and their tests score above the repository's cognitive complexity limit of 15, up to 68. These two scripts decide whether a signed installer may be published. A missed branch there can let a changed or wrongly signed file pass. While the functions stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files in `native-bridge/installer/scripts/`, with no behaviour change:

| File | Functions (score today → after) |
|---|---|
| `correspondence.py`, PE | `compare_pe` 33 → 11, `PeImage._validate_geometry` 27 → 14, `PeImage.__init__` 23 → 3, `parse_win_certificates` 16 → 5 |
| `correspondence.py`, Mach-O | `compare_slice` 65 → 5, `MachSlice._validate_command_ranges` 41 → 9, `MachSlice._validate_virtual_geometry` 37 → 2, `MachSlice._validate_layout` 26 → 10, `MachSlice.__init__` 22 → 12, `check_command_shape` 21 → 10, `parse_macho_container` 21 → 6, `compare_macho` 19 → 8 |
| `correspondence.py`, signatures and entitlements | `validate_code_directory` 65 → 0, `parse_signature` 39 → 8, `check_plist_budget` 35 → 1, `DerReader.value` 20 → 8, `canonical_plist` 18 → 9, `DerReader.tlv` 16 → 4 |
| `correspondence.py`, trees | `compare_tree` 34 → 7 |
| `release_gate.py`, stages | `credential_format_errors` 31 → 1, `check_stage_inputs` 27 → 5, `run_stage` 26 → 3, `package_debug` 24 → 14, `assemble` 21 → 8, `signer_policy` 20 → 2, `_codesign_check` 19 → 7, `_macos_outer` 18 → 6, `verify_unsigned_inputs` 17 → 11 |
| `release_gate.py`, validation | `_validate_containers` 68 → 10, `_signature_errors` 49 → 10, `main` 31 → 6, `validate` 30 → 11, `_validate_unsigned_and_boundaries` 29 → 13, `_validate_target` 24 → 9, `_check_correspondence` 17 → 14, `_validate_components` 17 → 5 |
| `test_correspondence.py` | `build_pe` 18 → 5 |
| `test_release_gate.py` | `test_credentials_exist_only_in_protected_environment_jobs` 20 → 9, `run_blocks` 17 → 12, `test_wrong_signer_and_weak_signatures_fail_closed` 16 → replaced by three tests |

- Remove the 40 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: two scripts and two test files of `native-bridge/installer/scripts/`. None of them is part of an installer; they run in the release and debug builds.
- Tooling data: `verify/complexity/baseline.tsv`.
