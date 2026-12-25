Planning: detailed

# Native Host Script Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 33 Python functions of the native host's acceptance tools and tests above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks and effects stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `9203678` and is kept in `patches/`.

**Tech Stack:** Python 3 standard library, `unittest`.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion of a test is changed or removed.
- Never regenerate, replace or commit a signing key. No script gains a signing or key-store command.
- Run commands from the repository root. File names below are relative to `native-bridge/host/scripts/`.

## Review Focus

The random comparison covered the first three; the existing suites cover the last two. Compare each with `design.md` in the review of its task.

- A run record has a value of a wrong type: the validator reports it and never crashes or passes it.
- A tester interrupts a run: the browser registration and the lock are given back, the record is written, then the program ends.
- A step fails while the run is assembled on Windows: the lock and the work directory are removed, except with a recovery journal.
- A copied checkout holds an extra file, a symlink or bytecode: the run is refused.
- The two phones would receive the same bytes, or a phone's app has another signer: the run stops before the send.

## Order and intermediate states

Tasks 1 to 4 each take their own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. They touch different files, so the branch passes all checks after every task. Task 4 comes last, so that Tasks 1 to 3 are proved by unchanged tests. Tasks 5 and 6 change no code unless they find a fault.

To apply a patch, run `git apply openspec/changes/pay-down-native-host-script-complexity/patches/<name>`. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request.

**Check commands of Tasks 1 to 4.** Run the suites at the same time:

```bash
out=$(mktemp -d)
for t in anchor build_contract driver evidence probes rig; do
  (python3 -m unittest discover -s native-bridge/host/scripts -p "test_$t.py" >"$out/$t.log" 2>&1; echo "$t $(grep ^Ran "$out/$t.log") $(tail -1 "$out/$t.log")") &
done; wait
grep -hE '^(ERROR|FAIL):' "$out"/*.log
python3 -I verify/complexity/cli.py check --full
```

Expected, the **base result**: anchor 70, build_contract 25, driver 150, probes 20 and rig 157 tests `OK`; evidence 220 tests with `failures=1, errors=1`, which are the two tests that `brainstorm.md` names and no other; `complexity: PASS`. A third failure is a fault of the split.

---

### Task 1 (tasks.md 1.1): Split the evidence validator

**Files:**
- Modify: `validate-evidence.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-validator.patch`

**Interfaces:** `validate_run`, `list_regular`, `norm_path`, `source_tree_sha256` and the `check_*` methods keep their names and signatures. Produces, private to the file:

| Function | Taken from |
|---|---|
| `_walk_regular(dirfd, prefix, files, problems)`, `_open_subdirectory(dirfd, name)` → descriptor or `None` | `list_regular` |
| `_load_manifest(run_dir)` → `(manifest, None)` or `(None, Result)`; `_verdict(declared, defects)` → `Result` | `validate_run` |
| `Checker._family()`, `_anchor_complete(a)`, `_check_source(a)`, `_check_evaluator(a)`, `_check_binary_provenance(a)` | `check_provenance` |
| `_check_manifest_block(tm, b, chrome_origin)`, `_manifest_problems(doc, recorded_origins, b)` → list, `_names_executable(path, b, family)` → bool | `check_test_manifest` |
| `_check_signing()`, `_check_chrome(chd)` | `check_context` |
| `_check_slot_transfers(slot, payload, entries, transfers)` → `{size: digest}`, `_check_receipt(slot, r, p, expected_digest, seen)`, `_check_rejections(sizes)` | `check_transfers` |
| `_check_action(a, prev_start)` → the next `prev_start` | `check_actions` |
| `_check_eof_pending(block)`, `_check_correlated_pending(spec, block)` | `check_pending_handling` |
| `_check_windows_wrapper(w)` | `check_wrapper` |
| `_check_capture(c)` → whether the file could be read, `_check_failed_setups()` | `check_captures` |
| `_parse_catalog(raw)` → `{rel: digest}`, `_matches_catalog(rel, listed)` → bool | `check_catalog` |

- [ ] **Step 1: Apply the patch** and compare it with the rule "Validator" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the eleven lines of `validate-evidence.py`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(native-host): split the evidence validator`.

### Task 2 (tasks.md 1.2): Split the lifecycle driver

**Files:**
- Modify: `anchor.py`, `lifecycle.py`, `probes.py`, `registration.py` and `runner.py` in `accdrv/`, `lifecycle-driver.py`, `physical-matrix.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-driver.patch`

**Interfaces:** the split functions keep their names and signatures. Produces:

| File | Function or type | Taken from |
|---|---|---|
| `anchor.py` | `_anchored_file_sha256(repo, rel)` → digest, or `None` for a deleted file; `_source_manifest(repo)` | `emit_anchor` |
| | `_walkable_dirs(current, prefix, dirs)`, `_checkout_file_sha256(full, rel)` | `walk_checkout` |
| | `_check_source_fields(doc)`, `_check_binary_fields(doc)` | `_check_document` |
| | `_read_evaluator_files(host_dir, digests)`, `_check_source_tree(actual, doc)`, `_read_executable(path, family)`, `_check_executable(validator, doc, host, family)` → the anchored path | `verify_anchor` |
| `lifecycle.py` | `_register(ctx, st, registration)` → the registration to undo, or `None`; `_run_actions(ctx, st)`; `_run_post_checks(rec, post_checks)` → the first interrupt, or `None` | `run_case` |
| `probes.py` | `_macos_controller(entry)` → `(properties, address)` | `parse_macos_bluetooth` |
| `registration.py` | `_diff_directory(d, before, after)` → list | `diff_snapshots` |
| `runner.py` | `_Assembly(case, host, family, rec, run, guard)` with `choose_host_name`, `record_identity`, `add_observer`, `prepare_chrome` and `release(state_dir, env)`; `record_identity` and `prepare_chrome` return `False` when the run must stop with its recorded reason | `execute_case` |
| | `_identify(case, host, anchor, family, attest, extension_dir)` → `(fields, (id, origin) or None, blocker or None)`; `_given(**options)`, `_session_options(popen, sleep)`, `_path_family(case)` | same |
| `lifecycle-driver.py` | `recover_registration(confirm_no_active_run)` → exit code | `main` |
| `physical-matrix.py` | `print_cases(path)` and `report_matrix(path)` → exit code; `host_problem(host, platform)` → text or `None` | `main` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Anchor", "`execute_case`", "`run_case`" and "Command lines" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the ten lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the eight files: `refactor(native-host): split the lifecycle driver`.

### Task 3 (tasks.md 1.3): Split the phone rig

**Files:**
- Modify: `accdrv/rig.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-rig.patch`

**Interfaces:** the actions that `acceptance/cases.json` names keep their names. A helper starts with `_`, because a test lists the public methods as actions. Produces:

| Function | Taken from |
|---|---|
| `RigConfig._check_serials(serials)` | `RigConfig.__init__` |
| `PhoneRig._fixture_ready(ctx, slot)` → bool, `_installed_apk(slot)` → `(apk sha256, certificate sha256)` | `bind_phones` |
| `_send_boundary_size(ctx, st, slot, entry, payload)` | `send_boundary_sizes` |
| `_armed_before_trigger(st, spec, armed)`, `_await_host_events(ctx, st, request_id)` → `(log, events of the request)`, `_raise_no_terminal(spec, still_pending, completes)`, `_check_before_shutdown_complete(entry, completes)` | `observe_pending_cancellation` |
| `_await_releases(ctx, st, slots, trig_ms)` → `{slot: result}`, `_check_release_observable(released)`, `_record_release_controls(ctx, trigger, in_time, ref)` | `observe_link_release` |

- [ ] **Step 1: Apply the patch** and compare it with the rule "Phone rig" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the five lines of `rig.py`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(native-host): split the phone rig`.

### Task 4 (tasks.md 2.1): Split the tests

**Files:**
- Modify: `test_build_contract.py`, `test_evidence.py`, `test_rig.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-tests.patch`

**Interfaces:** the split functions keep their names, signatures and results. Produces:

- `test_build_contract.py`: `check_gradle_references(code)`, `check_gradle_cargo(code)`, `check_gradle_outputs(code)`, `check_gradle_build_task(build)`, `check_clean_contract(gradle, clean_script)`, `check_action_pins(source)`, `check_host_jobs(source, jobs)`, `check_host_artifacts(source, macos)`, `check_reverse_patch(pristine)`, `check_vendored_crate()`, `check_host_uses_vendored_crate()`, each returning its list of violations; `read_vendor_manifest(listing, errors)` and `hash_vendored_files(vendor, errors)`, each returning `{name: digest}`.
- `test_evidence.py`: `synthetic_captures`, `synthetic_phones`, `synthetic_callbacks`, `synthetic_transfers`, `synthetic_pending`, `add_chrome_blocks`.
- `test_rig.py`: the marker `UNMODELLED`; `World._js_page`, `_js_armed`, `_js_scan`, `_start_scan`, `_js_connect`, `_js_send`, `_deliver`, `synthesize_port_closed`; `WorldChrome._release_links`, `_shutdown`.

- [ ] **Step 1: Apply the patch** and compare it with the rule "Simulated phones" in `design.md`. Check that every violation text that leaves a function arrives in another one.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the seven lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the four files: `test(native-host): split the complex tests of the acceptance scripts`.

### Task 5 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep 'native-bridge/host/scripts/' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run the check commands** once more. Expected: the base result.
- [ ] **Step 3: Compare the command lines** with the base commit. Extract it with `git archive $(git merge-base origin/master HEAD) native-bridge/host | tar x -C <new temporary folder>`, then run each of these with `python3 -I` there and here. Expected: the same output and exit code, which is the number in brackets.
  - `lifecycle-driver.py`: `--print-origin` (0), `--list-gaps` (0), `--case x` (3), `--recover-registration` (2)
  - `physical-matrix.py`: `--list` (0), `--check-matrix` (0), `--case x --host /x --output /x` (3), and `--case windows.none.ready-hygiene --output /x --host` with each of `relative`, `/x` and `/nope/veles-native-host.exe` (3)

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.

### Task 6 (tasks.md 3.2): MacBook

Load the `homepc` skill first and use its MacBook commands. Read only: no Chrome, no phone, no signing, no change of a setting. When the MacBook cannot be reached, ask the owner as `task-run`'s Park says; never report the run as done.

- [ ] **Step 1: Copy two trees** into a new temporary folder on the MacBook: `native-bridge/host` of the merge base and of this branch, each made with `git archive`.
- [ ] **Step 2: Run the suites** anchor, driver, evidence, probes and rig in both trees, with the check commands' loop. Expected: the same count and the same failing tests in both. Tests that need the git repository fail in both.
- [ ] **Step 3: Run the real Bluetooth probe** in both trees, from `native-bridge/host/scripts`: `python3 -c "import json; from accdrv import probes; print(json.dumps(probes.adapter_context('macos')))"`. Expected: the same line, with `"kind": "bluetooth"`. Compare the two lines there and record only that they are equal: `id_sha256` is derived from the computer's Bluetooth address.
- [ ] **Step 4: Record** the macOS and Python versions, the two commits and the results in `device-run.md` of this change, for the pull request. Remove the temporary folder.
