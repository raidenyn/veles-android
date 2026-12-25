## Why

Thirty-three Python functions of the native host's acceptance tools and their tests score above the repository's cognitive complexity limit of 15, up to 50. The tools decide whether a physical test run counts as evidence, and they put back the browser registration on a tester's computer. A missed branch there can accept bad evidence or leave a computer changed. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files in `native-bridge/host/scripts/`, with no behaviour change:

| File | Functions (score today → after) |
|---|---|
| `validate-evidence.py` | `check_transfers` 42 → 13, `check_context` 28 → 6, `check_provenance` 27 → 1, `check_test_manifest` 26 → 5, `validate_run` 23 → 10, `check_captures` 21 → 6, `check_actions` 19 → 9, `check_catalog` 19 → 12, `check_pending_handling` 19 → 9, `check_wrapper` 17 → 5, `list_regular` 16 → 0 |
| `accdrv/anchor.py` | `walk_checkout` 36 → 9, `verify_anchor` 24 → 4, `_check_document` 19 → 5, `emit_anchor` 18 → 8 |
| `accdrv/runner.py` | `execute_case` 40 → 14 |
| `accdrv/lifecycle.py` | `run_case` 25 → 6 |
| `accdrv/registration.py` | `diff_snapshots` 24 → 4 |
| `accdrv/probes.py` | `parse_macos_bluetooth` 18 → 8 |
| `physical-matrix.py` | `main` 21 → 8 |
| `lifecycle-driver.py` | `main` 16 → 14 |
| `accdrv/rig.py` | `observe_pending_cancellation` 34 → 10, `observe_link_release` 29 → 10, `send_boundary_sizes` 23 → 3, `bind_phones` 21 → 6, `RigConfig.__init__` 19 → 12 |
| `test_build_contract.py` | `check_gradle` 50 → 9, `check_host_workflow` 38 → 13, `check_vendored_patch` 22 → 6, `check_vendor_manifest` 17 → 6 |
| `test_rig.py` | `World.js` 45 and `WorldChrome.js` 21, both → under 11 |
| `test_evidence.py` | `build_valid_run` 32 → under 11 |

- Remove the 33 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: nine script files and three test files of `native-bridge/host/scripts/`. None of them ships.
- Tooling data: `verify/complexity/baseline.tsv`.
- The recorded hashes of the evaluator files change with their bytes, as with any edit: evidence recorded earlier stays bound to its own commit.
