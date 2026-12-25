## Why

Twenty-nine functions of the release and repository scripts score above the repository's cognitive complexity limit of 15, up to 113. These scripts decide which checks run before a push, which CI jobs may be skipped and what a release contains. A missed branch there can let an unchecked change or a wrong release pass. While the functions stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files in `scripts/`, with no behaviour change:

| File | Functions (score today → after) |
|---|---|
| `components.py` | `parse_map` 52 → 8, `main` 21 → 3 |
| `last_green.py` | `find_bases` 53 → 11, `_validate_run` 21 → 10, `Api.pages` 16 → 8 |
| `check-mac-comparisons.mjs` | `main` 33 → 2 |
| `release_plan.py` | `make_plan` 59 → 4, `main` 24 → 7 |
| `release_assets.py` | `stage` 30 → 9, `main` 18 → 6 |
| `release_ready.py` | `ready` 20 → 11 |
| `verify.py`, table and tools | `_load_related` 23 → 13, `_load_nodes` 22 → 4, `_load_step` 22 → 11, `_path_tool_candidates` 20 → 6, `Config._validated` 16 → 9 |
| `verify.py`, plan | `plan` 48 → 1, `_within_allowlist` 23 → 9, `_name_map_targets` 16 → 6 |
| `verify.py`, run and report | `run_gate` 113 → 5, `render` 30 → 2, `Runner.run` 25 → 8, `main` 25 → 8, `cleanup_orphans` 19 → 9 |
| `verify.py`, remembered passes | `_inputs_digest` 34 → 10, `entry_digest` 29 → 4, `remembered` 26 → 7, `_probe_resolved` 16 → 7, `snapshot_tree` 16 → 6 |

- Remove the 29 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: six Python scripts and one Node script in `scripts/`. The CI workflows, the release workflow and the verify gate run them; command lines, output and exit codes stay. No product code imports them.
- Tooling data: `verify/complexity/baseline.tsv`.
