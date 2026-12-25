Planning: detailed

# Installer Tooling Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 31 Python functions of the installer's other scripts above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks and findings stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `d5a1623` and is kept in `patches/`.

**Tech Stack:** Python 3.12 or later, standard library, `unittest`.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion, check or message is lost or weakened.
- Never regenerate, replace or commit a signing key. No step uses one.
- Native steps that did not run are reported as NOT RUN.
- Run commands from the repository root. File names below are relative to `native-bridge/installer/scripts/`.

## Review Focus

The random comparison ran each of these on old and new code, and the existing suites cover them. Compare each with `design.md` in the review of its task.

- An archive declares a huge count, size or offset, or hides bytes between, inside or after its members: it is refused before memory is spent, with the same code.
- A file in the input tree is a link, or changes while it is read: the inventory is refused.
- An evidence bundle holds a value of a wrong type, a capture outside its folder or a PASS after an unacknowledged failure: it is reported, and no later check is skipped that ran before.
- The tool lock or the observed tools lack an identity: the build stays blocked with the same message.
- A build file or workflow loses one of its guarantees: the contract checker still names that one.

## Order and intermediate states

Each of Tasks 1 to 4 takes its own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. The patches touch different files and need no order among themselves. The branch passes all checks after every task. Task 4 comes last, so that Tasks 1 to 3 are proved by unchanged tests. Task 5 changes no code unless it finds a fault.

To apply a patch, run `git apply openspec/changes/pay-down-installer-tooling-complexity/patches/<name>`. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request. The patch also shows the exact signatures.

Pull request #242 also removes lines of `baseline.tsv`. When a merge of `master` conflicts there, take `master`'s version, finish the merge and run `python3 -I verify/complexity/cli.py update`.

**Check commands of Tasks 1 to 5.** The suites run at the same time:

```bash
out=$(mktemp -d)
(cd native-bridge/installer/scripts && for t in test_*.py; do
  (python3 -m unittest "$t" >"$out/$t.log" 2>&1; echo "$t exit=$? $(grep ^Ran "$out/$t.log")") &
done; wait)
python3 -I verify/complexity/cli.py check --full
```

Expected, the **base result**: all 14 suites `exit=0`, with these counts: assemble_unsigned 46, build_contract 64, correspondence 84, debug_packaging 18, development 21, embedded_carrier 16, evidence 46, macos_package 41, nsis_behavior 17, package_inputs 68, release_gate 118 (121 once `master` holds #242), tool_observation 12, tools 13, windows_package 16; and `complexity: PASS`.

---

### Task 1 (tasks.md 1.1): Split the evidence validator and the tool lock

**Files:**
- Modify: `evidence.py`, `release_config.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-evidence-and-lock.patch`

**Interfaces:** the split functions keep their names and signatures. A function returns its list of errors where nothing else is said; the methods of `_Run` report through `self.err`. Produces, private to the file:

| Function | Taken from |
|---|---|
| `_matrix_row_errors(row, row_id, case, blockers)`, `_blocked_row_errors(row, row_id, case, blockers)` | `check_matrix` |
| `_index_capture(item, root)`, `_capture_file(path, root)` → the file or `None`, `_check_unlisted_captures()` | `_Run.index_captures` |
| `_is_valid_anchor(field, want)` → bool, `_check_binding_captures(captures, anchor, platform)` | `_Run.check_binding` |
| `_attempt_basics(entry, label, platform)` → `(case, started, ended)` or `None`, `_check_window_and_reason(entry, label, started, ended, window)`, `_check_resolves(entry, label, attempt_id, failures)` | `_Run.check_attempts` |
| `_check_pass_account(entry, requires, label, platform, accounts)`, `_check_moment(what, value, started, ended)`, `_check_actions(entry, case, label, started, ended)` and `_check_observations(…)` → each the items by id, `_check_declared_disposition(label, aid, action, captured, case)`, `_check_retention(requires, label, seen_obs, maintenance)` | `_Run.check_pass` |
| `_expected_operations(where, disposition, clean)` → the operations or `None`, `_check_clean_report(where, doc, disposition)` | `_Run.check_disposition` |
| `_target_errors(name, entry)`, `_macos_target_errors(entry)` | `_validate_targets` |
| `_tool_set_errors(tools)`, `_tool_errors(name, entry, requirement, target_names)`, `_tool_target_errors(name, tool_targets, requirement, target_names)` | `_validate_tools` |
| `_foreign_archive_errors(archives)`, `_nsis_path_errors(field, value)` | `_validate_archives` |
| `_observed_tool_errors(name, entry, observed_tools)`, `_observed_archive_errors(name, entry, seen)` | `_validate_observation` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Findings" and "Evidence" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the ten lines of these two files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the three files: `refactor(installer): split the evidence validator and the tool lock checks`.

### Task 2 (tasks.md 1.2): Split the package inventory

**Files:**
- Modify: `package_inputs.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-package-inputs.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to the file:

| Function or type | Taken from |
|---|---|
| `_path_prefixes(name, kind)` → yields `(prefix, kind, is_whole_path)`, `_check_repeated_prefix(known, prefix, kind, whole)` | `_finish` |
| class `_TreeWalk(root)`: `entries`, `empty_directories`, `pending`, `visit(directory, prefix, depth)`; `_open_unchanged(child, relative, info)` → `(descriptor, size)` | `build_inventory` |
| `_bad_extra(ident, what, why)` → the error, `_zip_ut_body(ident, body, central, what)`, `_zip_ux_body(ident, body, what)` | `_zip_extra_body` |
| `_zip_central_member(directory, cursor)` → `(member, next offset)`, `_zip_check_features(flags, method, need, disk)`, `_zip_check_type(member, external)`, `_zip_check_directory_member(member, file_type)` | `_zip_parse_central` |
| `_zip_stored_chunks(handle, member)` and `_zip_inflated_chunks(handle, member)` → yield chunks, `_zip_check_stream_end(member, inflater, remaining_in, produced)` | `_zip_member_chunks` |
| `_zip_directory_extent(record, eocd_offset)` → `(count, size, offset)` | `_scan_zip` |
| `_tar_header(handle, offset)` → the header or `None`, `_tar_extension(handle, offset, info, metadata_total, physical_size)` and `_tar_payload(handle, data_offset, info, physical_size)` → each the next header's offset | `_tar_preflight` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Refusals", "Archives" and "Trees" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the seven lines of `package_inputs.py`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(installer): split the package inventory`.

### Task 3 (tasks.md 1.3): Split the assembler, the development wrapper and the NSIS model

**Files:**
- Modify: `assemble_unsigned.py`, `development.py`, `nsis_model.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-assembler-and-model.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to each file:

| Function | Taken from |
|---|---|
| `_field_set_problems(config)`, `_minimum_os_problems(minimum, platform)`, `_policy_problems(policy)` → lists of problems | `check_config` |
| `_carrier_section(data)` → `(flags, offset, end)` | `verify_carrier` |
| `_tree_nodes(tree)` → `(relative path, path, is_directory)` list | `_tar_tree` |
| `_run_command(args)`, `_cmd_check_config(args)` → exit code | `main` of `assemble_unsigned.py` |
| `_read_production_config(config_dir, name)` → the config or `None`, `_production_extension_id(config, name)` → the id | `production_extension_ids` |
| `_check_descriptor_identity(descriptor, extension_id, expected_origin)`, `_check_host_image(host_binary, descriptor, expected_origin)`, `_check_maintenance_image(maintenance_path, descriptor, expected_origin)`, `_checked_package_dir(package_dir, host_file, descriptor)` → the absolute path | `validate_dev_build` |
| `_LABEL`, `_BLOCK_WORDS`; `Machine._block_target(words, blocks, pc)` → the next position; tables `_TARGETS` (instruction → method that returns a label) and `_EFFECTS` (instruction → method with an effect), with one method per instruction | `Machine.run` |
| `_split_macros(lines)` → `(macros, other lines)`, `_expand_macro(line, macros)` → lines, `_function_bodies(lines)` → `{name: lines}` | `load` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Refusals", "Development builds", "NSIS model", "Command line" and "Names the tests use" in `design.md`. Check that `_TARGETS`, `_EFFECTS` and `Return` together are exactly `SUPPORTED`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the eight lines of these three files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the four files: `refactor(installer): split the assembler, the development wrapper and the NSIS model`.

### Task 4 (tasks.md 2.1): Split the tests

**Files:**
- Modify: `test_build_contract.py`, `test_evidence.py`, `test_macos_package.py`, `test_windows_package.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-tests.patch`

**Interfaces:** the six functions keep their names, signatures and results. Produces:

- `test_build_contract.py`: `missing(text, expectations)` → the message of each `(needle, message)` whose needle the text lacks, and the constant `VERSION_INPUT`. `check_gradle` joins 26 functions, `check_producer_workflow` eight and `check_gate_boundary` six, each named `_<subject>_errors` and returning its findings. The numbered comments of the old sections are now their docstrings.
- `test_evidence.py`: `Bundle._action_result(case, action, n)` → `(text, returns)`, `Bundle._record(entry, reason, resolves)` → the entry.
- `test_macos_package.py`: `_string_literal_end(text, start)`, `_block_comment_end(text, start)` → each an index.
- `test_windows_package.py`: `_strip_line_comment(raw)` → the line.

- [ ] **Step 1: Apply the patch** and compare it with the rules "Findings" and "Contract checkers" in `design.md`. Check that every search text and message that leaves a function arrives in another one.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the six lines of these four files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the five files: `test(installer): split the build contract checkers and test helpers`.

### Task 5 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep -E 'installer/scripts/' verify/complexity/baseline.tsv | grep -vE '/(test_)?(correspondence|release_gate)\.py'` prints nothing.
- [ ] **Step 2: Run the check commands** once more. Expected: the base result.
- [ ] **Step 3: Compare the command lines** with the base commit. Make a copy of it with `git clone . <new temporary folder>` and check out `$(git merge-base origin/master HEAD)` there. Run each of these with `python3 -I` in the scripts folder of both. Expected: the same output and exit code, which is the number in brackets.
  - `evidence.py`: `check-matrix --cases ../acceptance/cases.json --matrix ../acceptance/matrix.json` (0), `validate --run /nope --cases ../acceptance/cases.json --anchor /nope` (2), `--help` (0)
  - `assemble_unsigned.py`, for `<p>` as `windows` and `macos`: `check-config --config ../config/fixture-<p>.json --channel fixture --platform <p> --require-tracked` (0), the same config with `--channel production --platform <p>` and without `--require-tracked` (1), `origin --config ../config/fixture-<p>.json` (0); and `--help` (0), no argument (2)
  - `package_inputs.py`: `inventory ../windows` (0)

Remove the temporary folder afterwards. Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.
