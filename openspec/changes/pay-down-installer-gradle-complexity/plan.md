Planning: detailed

# Installer Gradle Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring `registerInstallerProducer` in the root `build.gradle.kts` from 77 to 15 or less on cognitive complexity, with no behaviour change.

**Architecture:** The function's body becomes the class `InstallerProducer` with an inner class `InstallerSlot`; each task is registered by a function of its own. The code was written and measured in a scratch clone at `bff21e0` and is kept in `patches/`.

**Tech Stack:** Gradle 9.5.0 Kotlin DSL on Java 21, Python 3, bash. No Windows or macOS machine is needed.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No check of the contract test is removed or weakened.
- Never regenerate, replace or commit a signing key.
- Run commands from the repository root.

## Review Focus

The comparison covers all five. Check each in the review of Task 1.

- The second slot of a release build: it still runs after the first one, so two cargo builds never run at the same time.
- An environment that already holds `VELES_EMBEDDED_CARRIER` or `VELES_BUILD_CHANNEL`: the first engine build still removes both.
- `VELES_INSTALLER_VERSION` is set: only the production producer takes it.
- A debug build without one of its images, with a failing `dsymutil`, or with no symbols: the same warning or the same error.
- A Linux host: the producers still refuse to run, with the same text.

## Order and intermediate states

The build file, the contract test and the baseline change in one commit: the test fails with only one of the first two, and the complexity check fails when the baseline and the code disagree. Task 2 changes no code unless it finds a fault.

Install once: `python3 -I verify/complexity/cli.py install`.

**Check commands**, which may run at the same time:

```bash
python3 -I verify/complexity/cli.py check --full
python3 -I -m unittest discover -s native-bridge/installer/scripts -p "test_*.py"
bash openspec/changes/pay-down-installer-gradle-complexity/patches/compare-graph.sh bff21e0
```

Expected: `complexity: PASS`; the test run ends with `OK`; the comparison ends with these lines, in about half a minute:

```text
equal: Windows, 67 tasks, 1430 lines
equal: Mac, 67 tasks, 1435 lines
equal: Linux, 67 tasks, 1430 lines
```

- The five extra lines on macOS are the warnings of the symbol task. The script fails when a simulated tool did not start or when these warnings are missing, so an empty comparison cannot pass.
- The comparison reads `build.gradle.kts` from the working tree and works in a scratch folder under `~/.cache`, which it removes. `COMPARE_TMP=<dir>` selects another place, and `COMPARE_KEEP=<dir>` keeps the compared lists.
- When `master` moved and itself changed `build.gradle.kts`, compare with the merge base instead of `bff21e0`; the counts may then differ.
- When `/tmp` is full, set `TMPDIR` to an empty folder under `~/.cache` for these commands.

---

### Task 1 (tasks.md 1.1): Split the producer registration

**Files:**
- Modify: `build.gradle.kts`, `native-bridge/installer/scripts/test_build_contract.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-split.patch`

**Interfaces:** `registerInstallerProducer(taskName, channel, config, summary, kind): TaskProvider<Exec>` keeps its signature and its three calls. Produces:

| Where | Function | Does |
|---|---|---|
| `InstallerProducer` | `register(): TaskProvider<Exec>` | all slots, then the finishing task of the debug or the release kind |
| `InstallerProducer` | `registerConfigCheck()`, `registerSymbols()` | one task each |
| `InstallerProducer` | `installerSwiftArguments(scratch, configuration, binPath)` | moved, unchanged |
| `InstallerProducer` | `stagePdbSymbols(destination: File)` | copies the PDBs of both debug images |
| `InstallerProducer` | `Task.generateDsymSymbols(destination: File)` | one dSYM for each debug image |
| `InstallerSlot` | `register()` | the twelve tasks of the slot, and the order between slots |
| `InstallerSlot` | `assemblerArguments(binaries, output)` | moved, unchanged |
| `InstallerSlot` | `registerEngine`, `registerHost`, `registerFrontend`, `registerUninstaller`, `registerStage`, `registerAssemble`, `registerCarrierCheck`, `registerEngineEmbedded`, `registerStageEmbedded`, `registerAssembleFinal`, `registerEmbedCarrier`, `registerVerifyCarrier` | one task each; the tasks it depends on are its parameters |
| `test_build_contract.py` | `_symbol_step_errors(code, symbols)` | the PDB and dSYM checks, and that the symbol task runs both steps |

- [ ] **Step 1: Apply the patch.** `git apply openspec/changes/pay-down-installer-gradle-complexity/patches/1-split.patch`. When it does not apply because `master` moved, make the same split by hand by this table and the "Decisions" of `design.md`, and list that in the pull request.
- [ ] **Step 2: Compare the code** with the rules in `design.md`: `git diff --color-moved=dimmed-zebra --color-moved-ws=allow-indentation-change build.gradle.kts` shows moved lines dimmed. Only declarations, the two symbol functions and `register()` are new.
- [ ] **Step 3: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the line of `registerInstallerProducer`.
- [ ] **Step 4: Run the check commands.** Expected: the results above.
- [ ] **Step 5: Commit** the three files: `build: split the installer producer registration`.

### Task 2 (tasks.md 2.1): Prove the final code

- [ ] **Step 1: Run the check commands** on the committed code. Expected: the results above, and `grep build.gradle.kts verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run the gate** `node .agents/harness/verify-gate/cli.mjs run task-end` in the background and wait for it, with everything committed. Expected: no `FAIL` and no unexpected `NOT RUN`.
- [ ] **Step 3: Record for the pull request:** the comparison result; that the contract test changed and why; that no device run was made because no behaviour changes; and that a real installer build on Windows and macOS was NOT RUN, with the two labels that start one.
