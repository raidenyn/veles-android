Planning: detailed

# Release Scripts Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 29 functions of `scripts/` above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks, calls and output stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `f7345e0` and is kept in `patches/`.

**Tech Stack:** Python 3.8 or later, standard library, `unittest`; Node 22 or later with `node:test`.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency, no changed test.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- The scripts use the standard library only and run on Python 3.8.
- Run commands from the repository root. File names below are relative to `scripts/`.

## Review Focus

The comparison ran each of these on old and new code. Compare each with `design.md` in the review of its task.

- The GitHub API budget runs out in the middle of a candidate: evidence found so far stays, and every other component counts as never passed.
- An old-layout commit matches both git-cliff passes: it appears once in the notes and counts once for the version.
- The deadline passes between two steps, or a probe uses the last seconds: the step is `not reached`, and the run is incomplete and not failed.
- A producer creates different output for two consumers in one run: the node passes, and no pass is stored.
- A captured command is cut off: the group is ended, the log holds both streams and the result is a timeout.

## Order and intermediate states

Each of Tasks 1 to 4 takes its own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. The branch passes all checks after every task. Tasks 1 to 3 do not depend on each other. Task 4 changes the same file as Task 3 and its patch is made on top of it, so Task 4 comes after Task 3. Task 5 changes no code unless it finds a fault.

To apply a patch, run `git apply openspec/changes/pay-down-release-scripts-complexity/patches/<name>`. The patches leave the baseline out: the update command writes it. When a patch does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request. The patch also shows the exact signatures.

**Before Task 1:** run `./gradlew installGitCliff installGitleaks`, and `python3 -I verify/complexity/cli.py install` when the check reports a missing tool.

**Check commands of Tasks 1 to 5.** They do not depend on each other, so run them at the same time:

```bash
./gradlew scriptsTest
node --test scripts/check-mac-comparisons.test.mjs
python3 -I verify/complexity/cli.py check --full
```

Expected, the **base result**: all exit 0. The first prints `Ran 468 tests` and `OK`, the second `pass 11` and `fail 0`, and the third `complexity: PASS`. When `master` added tests, the first run on the unchanged code gives the test count.

---

### Task 1 (tasks.md 1.1): Split the component map, the CI evidence and the MAC guard

**Files:**
- Modify: `components.py`, `last_green.py`, `check-mac-comparisons.mjs`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-map-evidence-guard.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to the files:

| Function or type | Taken from |
|---|---|
| `components.py`: `_check_node(name, node)` with `_check_jobs`, `_check_legacy_release`, `_check_release`; `_check_owner_sections(cmap, nodes)` with `_check_file_name(name)` | `parse_map` |
| `components.py`: `_load_inputs(args)` → `(cmap, bases, notes)`, `_check_command(cmap, cwd)` and `_changed_command(args, cmap, bases, notes, cwd)` → the exit code, `_report_unaccounted(files)` → the exit code | `main` |
| `last_green.py`: `Api._items(path, data, key)` → the list of one page | `Api.pages` |
| `last_green.py`: `_validate_head(run)` | `_validate_run` |
| `last_green.py`: `_commit_shas(api, number)`, `_accepted_runs(api, sha, number, head_repo, head_ref)`, `_attempt_jobs(api, run)` → the jobs or `None`; class `_EvidenceSearch(cmap)`: `complete()`, `add_attempt(sha, jobs, specs)`, `result(exhausted)` | `find_bases` |
| `check-mac-comparisons.mjs`: `stop(message)`, which exits with 2; `parseArguments(args)` → `{ root, explicit, scans }`, `isDirectory(path)`, `defaultPaths(root)`, `requestedPaths(options)` | `main` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Validation", "CI selection" and "MAC guard" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the six lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the four files: `refactor(scripts): split the component map, CI evidence and MAC guard`.

### Task 2 (tasks.md 1.2): Split the release scripts

**Files:**
- Modify: `release_plan.py`, `release_assets.py`, `release_ready.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-release.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to the files:

| Function | Taken from |
|---|---|
| `release_plan.py`: `_plan_component(repo, cmap, name, previous, cliff)` → `Component`; `_check_previous(name, prefix, tag, current, previous)`, `_tag_pattern_args(prefix)`, `_legacy_pass(repo, cliff, node, lower, main_context)` → `(notes, reasons)` or `None`, `_bumped_version(name, prefix, tag, bumped, expected)` | `make_plan` |
| `release_plan.py`: `_parser()`, `_print_lines(lines)` → 0, `_check_manifest(previous, latest_tag)`, `_plan_from_args(args)` → `(plan, previous)`, `_write_plan(args, plan, previous)` | `main` |
| `release_assets.py`: `_release_sources(component, info, inputs)` and `_carry_sources(component, info, carried, previous_manifest)`, each → `(version, chosen)`; `_write_staged(plan, out, sources, entries)` → the digests | `stage` |
| `release_assets.py`: `_parse_inputs(items)`, `_stage_command(args)` | `main` |
| `release_ready.py`: `_component_problems(needs, component, action)` | `ready` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Release plan" and "Release assets" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the five lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the four files: `refactor(scripts): split the release planner and asset checks`.

### Task 3 (tasks.md 2.1): Split the table, the plan and the tool checks of the verifier

**Files:**
- Modify: `verify.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-verify-plan.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to the file:

| Function | Taken from |
|---|---|
| `_check_related_crates(related, where, repo)`, `_check_related_within(related, where)` | `_load_related` |
| `_load_platforms(record, kind, where)` → `(platforms, ci)`, `_load_reuse(record, inputs, where)` | `_load_step` |
| `_check_node_set(raw, cmap)`, `_load_command(entry, where, requirements, repo, seen)` → `Step` | `_load_nodes` |
| `_dotted_value(data, key)`, which raises `KeyError`; `_script_tokens(value)` → a list or `None`; `_within_tokens(ctx, relative, key)` → `(tokens, reason)` | `_within_allowlist` |
| `_plan_node(table, node, sel, gate, ctx, resolve)` → `NodePlan`; `_step_argvs(step, sel, gate, ctx, resolve, node_plan)` and `_related_argvs(step, sel, ctx, resolve, node_plan)`, each → the argvs, or `None` after adding the note or the failure | `plan` |
| `Config._validate_java_home(path)` | `Config._validated` |
| `_nvm_tool_version(ctx, env, args, req_id, run, name, executable)` | `_path_tool_candidates` |

`_name_map_targets` is split without a new function.

- [ ] **Step 1: Apply the patch** and compare it with the rules "Validation" and "Plan" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the eight lines `Config._validated`, `_load_nodes`, `_load_related`, `_load_step`, `_name_map_targets`, `_path_tool_candidates`, `_within_allowlist` and `plan`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(scripts): split the verifier's table and plan`.

### Task 4 (tasks.md 2.2): Split the gate run of the verifier

**Files:**
- Modify: `verify.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-verify-run.patch`, made on top of Task 3

**Interfaces:** the split functions keep their names and signatures. Produces, private to the file:

| Function or type | Taken from |
|---|---|
| `Runner._supervise(process, log_path, cutoff)` → `(code, timed_out)`, `_merge_streams(merged, out, err)` → the lines of both, `_close_quietly(handles)` | `Runner.run` |
| `_write_running_quietly(path, groups)`, `_signal_groups(processes, groups, sig)` | `cleanup_orphans` |
| `_with_notes(head, status, notes)`, `_trimmed_block(header, lead, tail, room)`, `_fit_blocks(blocks, budget)` → `(chosen, budget left)`, `_fit_notes(notes, budget)` | `render` |
| `_input_location(path, env, ctx)` → `(full, label)`, `_input_rows(path, mode, env, ctx)` | `_inputs_digest` |
| `_snapshot_directory(path, ctx, dirpath, dirnames, filenames)`, which raises `_FingerprintUnreadable` for a link or a special file | `snapshot_tree` |
| `_collect_requirement(table, req_id, requirements, producers)` and `_collect_requirements(table, step, requirements, producers)` → `False` when the table lacks one | `entry_digest` |
| `_planned_tools(table, node_plan)` | `_probe_resolved` |
| `_distinct_requirements(node_plan)`, `_reprobe(node_plan, table, ctx, env)` → `(resolved, failure)`, `_current_outputs(table, node_plan, ctx)` | `remembered` |
| `_record_outcome(steps, step_id, outcome, rerun)`, which replaces `_record_step`; `_record_unstarted(steps, step_id, status, rerun)` | `run_gate` |
| `_contended(outcome, reason)`, `_select_and_plan(outcome, gate, base, ctx, table, cmap)` → the environment or `None`; `_plan_in_environment(table, sel, gate, ctx, env)`, which `_list_mode` calls too | `run_gate` |
| dataclass `_GateRun`: `recordable`, `lookup`, `log_path(step)`, `execute()` | `run_gate` |
| class `_NodeRun(run, node, entry, node_plan)`: `execute()` and one method each for the remembered pass, the record before the run, an unresolved test, a step, its snapshots, its outcome and the pass store | `run_gate` |
| `_config_command(args, ctx)`, `_report_gate(result, ctx)`, each → the exit code | `main` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Gate order", "Node run", "Remembered passes", "Runner" and "Report" in `design.md`. Compare `_NodeRun` with the old loop of `run_gate` line by line.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the last ten lines of `scripts/verify.py`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(scripts): split the verifier's gate run`.

### Task 5 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep '^scripts/' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run the check commands** once more. Expected: the base result.
- [ ] **Step 3: Compare the plan listing** with the base code. Extract it with `git archive $(git merge-base origin/master HEAD) scripts .github | tar x -C <new temporary folder>`. From the repository root run `python3 -I <folder>/scripts/verify.py --list --branch`, then `python3 -I scripts/verify.py --list --branch`. They share one lock, so run them one after the other. Expected: both exit 0 with the same output.
- [ ] **Step 4: Run the tests on Python 3.8.** `VELES_GIT_CLIFF=build/release-tools/git-cliff/git-cliff VELES_GITLEAKS=build/release-tools/gitleaks/gitleaks <python3.8> -I -m unittest discover -s scripts/tests`, with absolute paths in both variables; `uv python find 3.8` prints the interpreter where `uv` has one. Expected: `OK` with the same test count. Without a Python 3.8, record that the step did not run; `test_verify_py38.py` still checks the syntax of `verify.py`.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says. It runs the new `verify.py` itself, which is its real-environment run.
