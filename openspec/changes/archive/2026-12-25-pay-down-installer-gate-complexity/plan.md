Planning: detailed

# Installer Release Gate Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 40 Python functions of the release gate, the signed-content comparator and their tests above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks, findings and commands stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `89c6587` and is kept in `patches/`.

**Tech Stack:** Python 3.12 or later, standard library, `unittest`.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion of a test is lost or weakened.
- Never regenerate, replace or commit a signing key. No step uses a signing identity or a credential.
- Native steps that did not run are reported as NOT RUN.
- Run commands from the repository root. File names below are relative to `native-bridge/installer/scripts/`.

## Review Focus

The existing suites cover each of these, and the random comparison ran them on old and new code. Compare each with `design.md` in the review of its task.

- A signed file holds changed content, moved sections or extra trailing bytes: the comparison fails with the same finding.
- A malformed file declares a huge count, size or depth: it is rejected before memory or time is spent on it.
- A signing step fails or raises an unexpected exception half way: the keychain, the scratch directory and the output are removed, and only the BLOCKED marker stays.
- A credential, the descriptor or the boundary record is wrong: the stage refuses before a credential is decoded or a command runs.
- An evidence bundle holds a value of a wrong type or a report of another platform: it never becomes ELIGIBLE.

## Order and intermediate states

Tasks 1 to 4 each take their own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. Tasks 2 and 3 change the same file, so the patch of Task 3 applies only after Task 2. The branch passes all checks after every task. Task 4 comes last, so that Tasks 1 to 3 are proved by unchanged tests. Tasks 5 and 6 change no code unless they find a fault.

To apply a patch, run `git apply openspec/changes/pay-down-installer-gate-complexity/patches/<name>`. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request. The patch also shows the exact signatures.

**Check commands of Tasks 1 to 5.** The suites run at the same time:

```bash
out=$(mktemp -d)
(cd native-bridge/installer/scripts && for t in test_*.py; do
  (python3 -m unittest "$t" >"$out/$t.log" 2>&1; echo "$t exit=$? $(grep ^Ran "$out/$t.log")") &
done; wait)
python3 -I verify/complexity/cli.py check --full
```

Expected, the **base result**: all 14 suites `exit=0`, with these counts: assemble_unsigned 46, build_contract 64, correspondence 84, debug_packaging 18, development 21, embedded_carrier 16, evidence 46, macos_package 41, nsis_behavior 17, package_inputs 68, release_gate 118, tool_observation 12, tools 13, windows_package 16; and `complexity: PASS`. From Task 4 on, release_gate has 121. Read the exit code, since some suites print tool output after `OK`.

---

### Task 1 (tasks.md 1.1): Split the comparator

**Files:**
- Modify: `correspondence.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-correspondence.patch`

**Interfaces:** the split functions and methods keep their names and signatures. Produces, private to the file (the classes' own private helper methods are in the patch):

| Function or type | Taken from |
|---|---|
| `PeImage._read_signature(r)`, `_read_file_header(r)` → three ints, `_read_optional_header(r, base)`, `_name_sections()` | `PeImage.__init__` |
| `PeImage._validate_raw_range(s)` | `PeImage._validate_geometry` |
| `_parse_win_certificate(table, offset)` → `(certificate, next offset)` | `parse_win_certificates` |
| `_read_certificate_table(s, signed, differences)`, `_same_pe_geometry(u, s)`, `_compare_pe_sections(u, unsigned, signed, differences)`, `_compare_pe_overlay(end, cert_offset, unsigned, signed, differences)` → padding, `_pe_allowed(u, s, unsigned_size, padding, certificates)` | `compare_pe` |
| `_bad_shape(command, message)` → `Reject`, `_check_string_shape(command, header)` | `check_command_shape` |
| `MachSlice._commands_of(ident)`, `_read_command(cursor)` | `MachSlice.__init__` and its validators |
| `MachSlice._validate_file_extent(segment)`; `_file_backed(section)`, `_first_overlap(spans)` → the two names or `None` | `_validate_layout`, `_validate_virtual_geometry` |
| `MachSlice._validate_memory_extent(segment)` | `_validate_virtual_geometry` |
| `MachSlice._validate_slice_range(command)`, `_linkedit_ranges(command, symbols)` → `(label, offset, size)` list, `_validate_linkedit_range(command, label, offset, size)` | `_validate_command_ranges` |
| class `_PlistWalk`: `visit(node)`, `next_node()` → the next node or `END` | `check_plist_budget` |
| `_canonical_scalar(value)` → list or `None` | `canonical_plist` |
| `DerReader._length(offset)` → `(length, next offset)`; `_boolean(body)`, `_integer(body)` | `DerReader.tlv`; `DerReader.value` |
| `_superblob(region, code)`, `_read_blobs(region, count, code)` → `{slot: blob}`, `_is_code_directory(slot)`, `_expected_magic(slot)`, `_slot_sha256(blob)`, `_decode_entitlement_slots(blobs)` | `parse_signature` |
| `HASHED_SLOTS`; class `_CodeDirectory(blob)`: `read_versioned_fields()`, `check_coverage(dataoff, allow_adhoc=)`, `read_names()`, `check_pages(data)`, `check_special_slots(blobs)` | `validate_code_directory` |
| `_read_fat_table(data)`, `_read_fat_slice(data, arch, cursor)` | `parse_macho_container` |
| class `_SliceComparison(u, s, tag)`: `compare_header()`, `compare_commands()`, `compare_linkedit_extent()`, `compare_content()`, `compare_entitlements(signature, policy)`, `allowed(signature)` | `compare_slice` |
| `_slice_keys(slices)`, `_container_difference(unsigned, signed)` → a difference or `None`, `_slice_architecture(arch, slice_)`, `_with_architecture(items, architecture)` | `compare_macho` |
| class `_TreeComparison(u, s, policy)`: `compare_entries()` → the sealed bundles, `compare_tickets(seals)`, `compare_empty_directories()` | `compare_tree` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Readers", "Comparisons" and "Limits" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the 19 lines of `correspondence.py`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(installer): split the signed-content comparator`.

### Task 2 (tasks.md 1.2): Split the gate's stages

**Files:**
- Modify: `release_gate.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-gate-stages.patch`

**Interfaces:** the split functions keep their names and signatures. Produces:

| Function | Taken from |
|---|---|
| `_descriptor_publishers(platform, descriptor, expected_commit)` and `_macos_signer_policy(platform, env, publishers)`, each → `(value, problems)`; `_publisher_problems(system, publisher, publishers)` | `signer_policy` |
| `_windows_credential_errors(env)`, `_macos_credential_errors(env)` | `credential_format_errors` |
| `_boundary_problems(request)` → `(problems, descriptor sha256)`; `_plan_problems(request)`; `_package_problems(request, descriptor_sha)` | `check_stage_inputs` |
| `_authorized_policy(request, env)` → `(policy, refusal or None)`; `_sign(stage_obj, policy)` → `(fragment, failure or None)`; `_record_stage(request, env, fragment)` → failure or `None`; `_discard_stage(stage_obj, failure, reports_existed=)` | `run_stage` |
| `_self_signed_evidence(stage, target, policy, display)`, `_developer_id_evidence(target, policy, display)`, `_signed_entitlements_sha256(stage, target)` | `_codesign_check` |
| `_notarize(stage, dmg, app, key)` → the evidence fields | `_macos_outer` |
| `_load_provenance(path)`, `_ab_problem(report, first, second)` → text or `None` | `verify_unsigned_inputs` |
| `_assembly_problems(request)`, `_build_release_container(stage)` → failure or `None` | `assemble` |
| `_debug_input_refusal(platform, tree, config, commit)` → refusal or `None`, `_build_debug_container(platform, working_tree, output, nsis_path, stage)`, `_build_debug_package(tree, output, metadata, symbols, nsis_path, stage)` → `(symbol names, failure or None)` | `package_debug` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Stage start", "Stage end", "Native commands" and "Names the tests use" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the nine lines of the functions in the "stages" row of `proposal.md`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(installer): split the stages of the release gate`.

### Task 3 (tasks.md 1.3): Split the gate's validation

**Files:**
- Modify: `release_gate.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-gate-validation.patch`

**Interfaces:** the split functions keep their names and signatures. A function returns its list of errors where nothing else is said. Produces:

| Function | Taken from |
|---|---|
| `_validate_descriptors`, `_validate_recipes` and `_selected_reports`, each `(evidence, expected_targets)` → `(value, errors)`; `_mapping(value)` → the dictionary or `{}` | `validate` |
| `_validate_report_binding(report, target, descriptor, recipe, commit)`, `_is_sealed(seal)` → bool, `_validate_tools(tools, names)` | `_validate_target` |
| `_validate_unsigned(bundle, evidence, unsigned, target)`, `_boundary_errors(boundary, report, descriptor)` | `_validate_unsigned_and_boundaries` |
| `_difference_codes(document)` → the codes | `_check_correspondence` |
| `_validate_component(bundle, evidence, entry, spec, platform, policy)` | `_validate_components` |
| `_windows_trust_errors(label, signature)`, `_macos_trust_errors(label, signature, policy)` | `_signature_errors` |
| `GATEKEEPER_FIELDS`, `_self_signed_dmg_errors(entry)`, `_notarized_dmg_errors(entry)`, `_is_pass_tree_comparison(document)` → bool, `_dmg_contents_errors(bundle, evidence, entry)` | `_validate_containers` |
| `_parser()`, `_cmd_descriptor_set_digest(entries)` and `_cmd_validate(args)` → exit code, `_run_job(args, env)` → `Outcome` | `main` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Validation" and "Command line" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the last eight lines of `release_gate.py`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(installer): split the bundle validation of the release gate`.

### Task 4 (tasks.md 2.1): Split the tests

**Files:**
- Modify: `test_correspondence.py`, `test_release_gate.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-tests.patch`

**Interfaces:** `build_pe` and `run_blocks` keep their names, signatures and results. Produces:

- `test_correspondence.py`: `pe_sections(raws, rvas, gap_before_rdata)`, `patch_sections(sections, section_overrides)`, `pe_optional_header(pe32plus, *, …)`.
- `test_release_gate.py`: `_ends_block(line, indent)`; `OrchestrationShapeTests._assert_nested_signing_fails(platform, fake, code)`.
- `test_wrong_signer_and_weak_signatures_fail_closed` becomes `test_wrong_windows_signer_and_weak_signatures_fail_closed`, `test_wrong_macos_entitlements_fail_closed` and `test_wrong_macos_signer_and_weak_signatures_fail_closed`.
- `test_secrets_are_mapped_only_by_the_signing_steps` takes the step-level half of `test_credentials_exist_only_in_protected_environment_jobs`.

- [ ] **Step 1: Apply the patch** and compare it with the rule "Tests" in `design.md`. Check that every fake and every assertion that leaves a test arrives in another one.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the four lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result with 121 tests in release_gate.
- [ ] **Step 4: Commit** the three files: `test(installer): split the complex tests of the release gate`.

### Task 5 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep -E 'scripts/(test_)?(correspondence|release_gate)\.py' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run the check commands** once more. Expected: the base result with 121 tests in release_gate.
- [ ] **Step 3: Compare the command lines** with the base commit. Extract it with `git archive $(git merge-base origin/master HEAD) native-bridge/installer | tar x -C <new temporary folder>`, then run each of these with `python3 -I` there and here. Expected: the same output, report and exit code, which is the number in brackets.
  - `release_gate.py`: `recipe-digest --platform windows` (0), the same with `macos` (0), `descriptor-set-digest --target macos-arm64=<64 times a>` (0), `descriptor-set-digest --target x` (2), `validate --bundle /nope --commit x --platform both` (1), `--help` (0)
  - `correspondence.py`, with `--report <temporary file>` and the same file as `--unsigned` and `--signed`: `fixtures/correspondence/veles-fixture-arm64.macho --kind macho` (1), `fixtures/correspondence/veles-fixture-x64.exe --kind pe` (1); and `--kind x` alone (2)

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.

### Task 6 (tasks.md 3.2): Real signatures on the MacBook

Load the `homepc` skill first and reach the MacBook only through its `homepc` command. Work on copies in a new temporary folder: no signing identity, no keychain, no credential, no notarization, no change of a setting, nothing installed. `codesign --sign -` is an ad-hoc signature and uses no key.

- [ ] **Step 1: Look for Python 3.12 or later** on the MacBook. `correspondence.py` needs it; the system Python 3.9 is too old. When there is none, do Step 3 there, copy its files back, do Step 4 on Linux, since the comparator only reads bytes, and record Step 5 as NOT RUN. When the MacBook cannot be reached, record the whole run as NOT RUN with the reason. In both cases list it in the pull request and go on: behaviour does not change, so no device run is required.
- [ ] **Step 2: Copy two trees** into the temporary folder, or into one on Linux when Step 4 runs there: `native-bridge/installer` of the merge base and of this branch, each made with `git archive`.
- [ ] **Step 3: Make the signed files.** Copy `veles-fixture-arm64.macho` and sign the copy with `codesign --force --sign -`. Copy `/usr/bin/true`, which Apple signed.
- [ ] **Step 4: Compare both versions** of `correspondence.py --kind macho --report <file>` on two pairs: the fixture with its ad-hoc signed copy, and the copy of `/usr/bin/true` with itself. Expected: for each pair both versions write the same report and exit with the same code. The verdict itself is not the point; an ad-hoc signature is refused by design.
- [ ] **Step 5: Run the suites** correspondence and release_gate in both trees. Expected: the same failing tests in both, and three more tests in release_gate on this branch. Tests that need files outside the copied folder fail in both.
- [ ] **Step 6: Record** the macOS and Python versions, the two commits, the reports' SHA-256 and the results in `device-run.md` of this change, for the pull request. Name there what is NOT RUN: Developer ID and Authenticode signing, notarization, `makensis`, and the release workflow. Remove the temporary folder and run `homepc --host mac session end`.
