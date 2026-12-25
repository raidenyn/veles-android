## Why

Thirty-one Python functions of the installer's scripts score above the repository's cognitive complexity limit of 15, up to 247. They inventory archives, validate the tool lock and acceptance evidence, assemble the unsigned installer and check the build contract. A missed branch there can let unlisted content into a package or accept a build that should be refused. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files, with no behaviour change:

| Function | File in `native-bridge/installer/scripts/` | Score today | After |
|---|---|---|---|
| `_Run.check_pass` | `evidence.py` | 52 | 2 |
| `_Run.index_captures` | `evidence.py` | 33 | 2 |
| `_Run.check_attempts` | `evidence.py` | 32 | 14 |
| `check_matrix` | `evidence.py` | 29 | 11 |
| `_Run.check_disposition` | `evidence.py` | 27 | 11 |
| `_Run.check_binding` | `evidence.py` | 24 | 9 |
| `_validate_observation` | `release_config.py` | 37 | 9 |
| `_validate_tools` | `release_config.py` | 31 | 3 |
| `_validate_archives` | `release_config.py` | 28 | 11 |
| `_validate_targets` | `release_config.py` | 23 | 2 |
| `_zip_parse_central` | `package_inputs.py` | 47 | 2 |
| `_tar_preflight` | `package_inputs.py` | 43 | 13 |
| `build_inventory` | `package_inputs.py` | 39 | 3 |
| `_zip_member_chunks` | `package_inputs.py` | 37 | 4 |
| `_zip_extra_body` | `package_inputs.py` | 22 | 3 |
| `_finish` | `package_inputs.py` | 18 | 7 |
| `_scan_zip` | `package_inputs.py` | 17 | 11 |
| `check_config` | `assemble_unsigned.py` | 39 | 15 |
| `_tar_tree` | `assemble_unsigned.py` | 21 | 9 |
| `main` | `assemble_unsigned.py` | 17 | 5 |
| `verify_carrier` | `assemble_unsigned.py` | 16 | 10 |
| `production_extension_ids` | `development.py` | 26 | 4 |
| `validate_dev_build` | `development.py` | 23 | 6 |
| `Machine.run` | `nsis_model.py` | 70 | 14 |
| `load` | `nsis_model.py` | 27 | 3 |
| `check_gradle` | `test_build_contract.py` | 247 | at most 10 |
| `check_producer_workflow` | `test_build_contract.py` | 135 | at most 10 |
| `check_gate_boundary` | `test_build_contract.py` | 74 | at most 10 |
| `Bundle.attempt` | `test_evidence.py` | 22 | 13 |
| `strip_swift_comments` | `test_macos_package.py` | 26 | 9 |
| `strip_comments` | `test_windows_package.py` | 16 | 0 |

- Remove the 31 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: six modules and four test files of `native-bridge/installer/scripts/`.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change to a command line, a message, a report, a file format, the tool lock, a workflow, a dependency or the installer itself.
