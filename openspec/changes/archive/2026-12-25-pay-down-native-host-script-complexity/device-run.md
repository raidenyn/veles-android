# MacBook run

Read only: no Chrome, no phone, no signing, no change of a setting. macOS 26.5.2, Python 3.9.6, on 2026-12-25.

Compared: `native-bridge/host` of the merge base `9203678b` and of this branch at `8bf74db`, each taken with
`git archive` into one temporary folder on the MacBook. The folder was removed after the run.

| Suite | Merge base | This branch |
| --- | --- | --- |
| `test_anchor.py` | 70 run, OK | 70 run, OK |
| `test_driver.py` | 150 run, OK (1 skipped) | 150 run, OK (1 skipped) |
| `test_evidence.py` | 220 run, 1 failure, 3 errors | 220 run, the same 1 failure and 3 errors |
| `test_probes.py` | 20 run, OK | 20 run, OK |
| `test_rig.py` | 157 run, OK | 157 run, OK |

The four tests of `test_evidence.py` that fail in both copies:

- `test_anchor_binds_actual_binary_and_evaluator_bytes`
- `test_real_repo_anchor_is_computable_and_sees_untracked_evaluator_files`
- `test_tracked_modification_changes_tree_hash_but_revision_stays`
- `test_failed_setups_are_indexed_to_existing_historical_evidence`

The copy holds `native-bridge/host` only, without a git repository and without the files outside that folder.

Real Bluetooth probe: `probes.adapter_context('macos')` returned the same line in both copies, with
`"kind": "bluetooth"`. The line itself is not recorded: its `id_sha256` comes from the Bluetooth address.
