Planning: detailed

# Installer Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 34 Rust functions of the installer above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks and effects stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `fadadf0` and is kept in `patches/`.

**Tech Stack:** Rust 1.98.0, cargo, the `windows` crate, Gradle, NSIS and SwiftPM for the debug installers, Chrome with Native Messaging.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no new public item, no dependency change.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion and no case of a test is removed.
- Never regenerate, replace or commit a signing key. The debug build signs with none; run no signing script.
- Leave the production installation alone on every machine: the folder `NativeBridge`, the host name `me.nagaev.veles.bridge` and its registration.
- Do not edit `native-bridge/installer/acceptance/`.
- Run commands from the repository root unless a step names a folder.

## Review Focus

- The power goes off or the installer is killed in the middle of a step: the next run finishes or restores. The crash tests in `tests/transaction.rs` and `tests/operations.rs` stop before every platform call; Task 4 must keep every such case.
- The user uninstalls while Chrome still runs the host: the removal is deferred as `cleanup-pending`, and the installation still works. Task 6 runs it.
- The user put a file of their own in the install folder: uninstall keeps it and reports it. Task 6 runs it.
- An installed file is damaged: repair restores it and nothing else. Task 6 runs it.
- An installed program removes itself: its files are gone after it has ended. Task 6 runs it.

## Order and intermediate states

Tasks 1 to 4 each take their own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. They touch different files, so after every task the branch builds and all checks pass; this was tried in the clone, patch by patch. Tasks 5 and 6 change no code unless they find a fault. A fault that they find is fixed in its file, and Task 5 and the scenarios of that file run again.

To apply a patch, run `git apply openspec/changes/pay-down-installer-complexity/patches/<name>`. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request.

Prepare once: `rustup show active-toolchain` in `native-bridge/installer/` installs the toolchain with both targets.

**Check commands of Tasks 1 to 4**, the last one beside the others, since the first ones share a target folder:

- `./gradlew bridgeInstallerFormat bridgeInstallerLint bridgeInstallerTest`
- in `native-bridge/installer/`, once for each `<target>` of `x86_64-pc-windows-msvc` and `aarch64-apple-darwin`: `CARGO_TARGET_DIR=../../build/native-bridge/installer-clippy cargo clippy --locked --all-targets --target <target> -- -D warnings`
- `python3 -I verify/complexity/cli.py check --full`

Expected: all pass, with 244 tests in the crate and `complexity: PASS`.

In every "Update the baseline" step run `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes lines, namely those of the task's files.

---

### Task 1 (tasks.md 1.1): Split the cleanup helper and the signature inventory

**Files:**
- Modify: `cleanup.rs`, `cleanup/native.rs` and `inventory.rs` in `native-bridge/installer/src/`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-cleanup-and-correspondence.patch`

**Interfaces:** nothing public changes. Produces, private to each file:

| File | Function or type | Taken from |
|---|---|---|
| `cleanup.rs` | `struct AcceptedRequest`: the request, its capability and the deadline | `run` |
| | `receive_request(channel, started, hard) -> Result<AcceptedRequest, CleanupCompletion>` | same |
| | `authorize(channel, fs, &AcceptedRequest) -> Result<(), CleanupReason>` | same |
| | `remove_entries(fs, &AcceptedRequest) -> CleanupCompletion`, `remove_entry(root, entry, deadline) -> RemoveOutcome` | same |
| | `validate_entries(&[CleanupEntry]) -> InstallResult<()>` | `parse_request` |
| `cleanup/native.rs` | `MacosChannel::settled_state(&self) -> Option<ParentState>`, `exit_state(&mut self) -> Option<ParentState>` | `parent_state` |
| `inventory.rs` | `verify_signature_artifacts(canonical_paths, sealed) -> InstallResult<()>` | `verify_correspondence` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Cleanup helper" and "Parent state" in `design.md`.
- [ ] **Step 2: Update the baseline.** Four lines go.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the four files: `refactor(installer): split the cleanup helper and the signature inventory`.

### Task 2 (tasks.md 1.2): Split the platform code

**Files:**
- Modify: in `native-bridge/installer/src/`: `platform.rs`, and in `platform/`: `macos.rs`, `native.rs`, `native/anchor.rs`, `pe.rs`, `windows.rs`; `verify/complexity/baseline.tsv`
- Patch: `patches/2-platform.patch`

**Interfaces:** nothing public changes. Produces, private; `macos.rs` uses `add_carrier_bytes` as `super::add_carrier_bytes`:

| File | Function | Taken from |
|---|---|---|
| `platform.rs` | `note_owned_image(paths, entry, depth, names, pending) -> io::Result<()>` | `owned_image_names` |
| | `captured_ancestor(&Path) -> InstallResult<AncestorIdentity>`, `captured_target(&Path, PathKind) -> InstallResult<Option<FileIdentity>>` | `ValidatedPath.build` |
| | `expected_payload_tree(entries)`: the files and the directories; `check_payload_entry(path, relative, files, directories) -> InstallResult<bool>`: whether to enter it | `verify_closed_payload_tree` |
| | `add_carrier_bytes(total: &mut u64, length: u64) -> InstallResult<()>` | `walk_carrier` |
| `macos.rs` | `child_relative`, `copy_carrier_link`, `copy_carrier_directory`, `copy_carrier_file` | `copy_carrier_tree` |
| | `discard_created_leaf(directory: c_int, fd: c_int, name: &CString)` | `write_durable` |
| `native.rs` | `check_layout_ancestor(current, is_container, metadata)`, `create_missing_ancestors(fs, parent)`, `ensure_private_directory(fs, directory)` | `native_ensure_layout` |
| `anchor.rs` | `walked_names(components) -> InstallResult<Vec<String>>` | `open_walked` of the Windows module |
| `pe.rs` | `ResourceReader::matches_stage`, `ResourceReader::descend` | `walk` |
| `windows.rs` | `open_component(parent, name, directory, leaf_share) -> InstallResult<File>` | `anchored_open_below` |
| | `unsafe fn require_private_ace(ace, own_sid) -> InstallResult<()>` | `validate_private_directory_handle` |
| | `fill_carrier(source, created_file) -> InstallResult<()>` | `install_carrier` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Paths and trees", "Windows handles" and "macOS copy" in `design.md`. Linux tests run neither `windows.rs` nor `macos.rs`: read those two line by line.
- [ ] **Step 2: Update the baseline.** Twelve lines go.
- [ ] **Step 3: Run the check commands.** The two clippy runs are the ones that compile the platform files.
- [ ] **Step 4: Commit** the seven files: `refactor(installer): split the installer's platform code`.

### Task 3 (tasks.md 1.3): Split the operations and the transaction

**Files:**
- Modify: `operations.rs` and `transaction.rs` in `native-bridge/installer/src/`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-operations-and-transaction.patch`

**Interfaces:** nothing public changes. Produces, private except for `payload_directories`:

| File | Function | Taken from |
|---|---|---|
| `operations.rs` | `load_removal_intent`, `uninstall_without_receipt`, `uninstalled`, `stage_coordinator`, `finish_file_removal`, `require_leaves_absent` | `uninstall` |
| | `inspect_without_receipt(paths, live) -> InstallReport` | `inspect` |
| | `claimed_maintenance_files(paths, package, receipt)` | `RepairPlan.prepare` |
| | `retained_repair_source(paths, receipt, relative, tail, sha256)` | `maintenance_repair_source` |
| `transaction.rs` | `pub(crate) payload_directories(package, version_relative) -> Vec<String>` | `Plan.prepare` and `RepairPlan.prepare` |
| | `carrier_claims`, `owned_registration_snapshot` | `Plan.prepare` |
| | `check_selected_package(paths, package, prior, current)` | `activate_retained` |
| | `retained_leaf_size`, `retained_claim` | `retained_claims` |
| | `check_recorded_history`, `uncommitted_rollback_policy`, `check_committed_rollback` | `authenticate_for_completion` |
| | `replaced_preimage`, `retained_preimage` | `maintenance_plan` |
| | `recorded_preimage`, `replaced_file_metadata` | `restore_maintenance_preimages` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Uninstall", "Recovery", "Claims" and "Shared directories" in `design.md`.
- [ ] **Step 2: Update the baseline.** Ten lines go.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the three files: `refactor(installer): split the installer's operations and transaction`.

### Task 4 (tasks.md 2.1): Split the tests

**Files:**
- Modify: `operations.rs` and `transaction.rs` in `native-bridge/installer/tests/`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-tests.patch`

**Interfaces:** no test is renamed. Produces, private:

- `operations.rs`: `trusting`, `interrupted_rollback`, `trusting_installed`, `refused_upgrade`; `enum RollbackWindow` with `of` and `label`; `struct Exercised` with `note` and `assert_both`; `struct RecoveryCase` with `complaint`; the forging helpers `drop_denial`, `name_as_replaced`, `write_forged`, `replace_old_manifest`, `retag_as_install`, `retag_receipt_as_install`, `forge_install_tags` and `enum HistoryRewrite` with `apply`.
- `transaction.rs`: `assert_durable_boundaries`, `recovered_state`, `assert_completed_install`, `assert_recovery_outcomes`.

- [ ] **Step 1: Apply the patch.** For each of the eight tests check that every case still runs and that each assertion that leaves the test arrives in a helper.
- [ ] **Step 2: Update the baseline.** Eight lines go.
- [ ] **Step 3: Run the check commands.** The number of tests stays 244.
- [ ] **Step 4: Commit** the three files: `test(installer): split the complex installer tests`.

### Task 5 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep 'native-bridge/installer/.*\.rs' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run** the check commands and `./gradlew bridgeInstallerScriptsTest`. Expected: all pass.
- [ ] **Step 3: Run the crate's tests on the PC and the Mac**, at the same time. Load the `homepc` skill, run `homepc ensure` and `homepc --host mac status`, and take a lease on both. Send `git bundle` of the commit and clone it into a new run folder (`%TEMP%` on the PC, `~/homepc/work/` on the Mac). In `native-bridge/installer/` run `cargo test --locked --no-fail-fast` with its own `CARGO_TARGET_DIR`. Expected: no failure, with 243 tests on the PC and 251 on the Mac, 11 of them in `native_windows` and 6 in `native_macos`. On the Mac start it detached and write a log, because the connection can drop; `tests/operations.rs` needs several minutes there, with the base commit too.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says. CI repeats the tests on Linux, Windows and macOS.

### Task 6 (tasks.md 3.2): The debug installer on Windows and macOS

The engine under test is `carrier.exe` of the assembled package on Windows and the engine inside `carrier.app` on macOS. The frontends start it with the same arguments (`installer.nsi`, `App.swift`), and they do not change. When a machine cannot be reached, or the debug installer cannot be built there, ask the owner as `task-run`'s Park says; the other way to a build is the pull request label `build-windows-installer` or `build-macos-installer`, which needs the owner's approval. That build has one version and an extension id that no extension has, so it leaves the Chrome scenarios and the update to B NOT RUN. Never report a scenario as done that did not run.

- [ ] **Step 1: Protect what is there.** List the fixture installation of each machine:

| | Windows | macOS |
|---|---|---|
| Folder | `%LOCALAPPDATA%\Veles\NativeBridgeFixture` | `~/Library/Application Support/Veles/NativeBridgeFixture` |
| Host manifest | `HKCU\Software\Google\Chrome\NativeMessagingHosts\me.nagaev.veles.bridge.fixture` | `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/me.nagaev.veles.bridge.fixture.json` |
| Apps entry | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\VelesNativeBridgeFixture` | none |

In December 2026 the PC had none and the Mac had one of 2026-11-09. Write down the file list with SHA-256 values, then move the folder and the manifest into the run folder. Do the same on the PC when something is there now. Also record the SHA-256 or value of the production manifest, to prove at the end that it did not change.

- [ ] **Step 2: Build two versions** in the clones of Task 5. Make a small unpacked test extension with its own `key` in `manifest.json`, the permission `nativeMessaging` and one page. In the clone set `ids.fixture` of `native-bridge/installer/config/extension-ids.json` to its id and commit there. Run `./gradlew bridgeInstallerDebug` and copy the package out of the build folder as version A, as below; the next build deletes it. Then set `version` in `native-bridge/installer/config/fixture-<platform>.json` to `0.1.1`, commit, build again and copy version B. These commits never leave the clones. Record the SHA-256 of both engines.
  - Package on Windows: copy `build/native-bridge/installer/slots/debug/fixture/a/assembled-final/tree`. As built it is refused with `trust-denied`; the packaging step completes it. Do the same on the copy: call `seal_debug_package("windows", Path(<copy>))` of `native-bridge/installer/scripts/release_gate.py` once, then copy `uninstall.exe` of the copy to `package\payload\maintenance\uninstall.exe`. The package folder is `<copy>\package`.
  - Package on macOS: mount the DMG in `build/native-bridge/installer/out/debug/`, copy the app with `ditto` and unmount it. The package folder is `<app copy>/Contents/Resources/package`, and the engine is `carrier.app/Contents/MacOS/veles-bridge-maintenance` in it.
  - Windows build: start from the Visual Studio developer shell for x64. The build needs PowerShell 7, which the PC did not have: put the official zip of PowerShell in the run folder, compare its SHA-256 with the published one, and add it to `PATH` for that shell only. Get NSIS with `native-bridge/installer/scripts/provision-nsis.ps1`, as `.github/workflows/build-native-windows.yml` does.
  - macOS build: Xcode 26.6 (17F113) is there.

- [ ] **Step 3: Run the scenarios** on both machines with `<engine> <operation>`; `install` and `repair` take `--package <absolute package folder>`. The SSH session of the PC is elevated: run the engine and Chrome there from a scheduled task of the signed-in user without highest privileges. Record the JSON report and the exit code of every call. Chrome uses a new empty profile; on macOS copy the installed manifest into `<profile>/NativeMessagingHosts/`, because Chrome reads it there for a profile of its own; copy it again after every `install`, since it names the folder of one version. Load the test extension with the DevTools command `Extensions.loadUnpacked`, as `native-bridge/host/scripts/accdrv/chrome.py` does; Chrome ignores `--load-extension`. In the page of the test extension, connect to `me.nagaev.veles.bridge.fixture` and send `{"envelope_version":1,"type":"hello","request_id":"h1","api_versions":[1]}`. Close the page and wait until the host has ended before every `install`, `repair`, `rollback` and `uninstall`, except in the row that tests a running host.

| Scenario | Expected | Split code it runs |
|---|---|---|
| `inspect` with nothing installed | state `absent`, exit 0 | `inspect_without_receipt` |
| `install` A | exit 0; folder, manifest and registration are there; `inspect` agrees | layout, payload tree, `Plan.prepare`, carrier copy, durable writes |
| Connect from Chrome | the host answers `hello` with version 0.1.0 | the installed files and the manifest |
| `uninstall` while Chrome holds the host | after up to 10 s state `failed` with `cleanup-pending`, exit 1; the host still answers; closing the page ends it | `owned_image_names`, quiescence |
| Overwrite the installed maintenance engine with other bytes, then `inspect` and `repair` with A | `damaged` with exit 0, then `repaired` with exit 0; the file has its old SHA-256, and Chrome connects | `RepairPlan.prepare`, `maintenance_repair_source` |
| `install` B | exit 0; Chrome connects and the host names version 0.1.1; the files of A are still under `versions` | `maintenance_plan`, `retained_claims`, preimages |
| `rollback` | `no-rollback`, exit 1, since the fixture policy lists no payload for a rollback; B still answers in Chrome | rollback policy |
| `uninstall` with a file `note.txt` of your own in the folder | `uninstalled` with the warning `leftover-files`, exit 0; the file is still there with its content, the manifest and the host are gone | `uninstall`, `require_leaves_absent` |
| Delete `note.txt`, `install` A, then `uninstall` with the installed maintenance engine itself | the folder and the registration are gone after the helper ended. When the report says `cleanup-pending`, `uninstall` with the engine of package A finishes it | `stage_coordinator`, `finish_file_removal`; on Windows also cleanup `run` in the helper. macOS has no helper in the package |

An allowed rollback and a crash in the middle need a policy and a stop that a debug build does not offer; the crate's tests run both on the two machines in Task 5, and `cleanup_helper_image_disappears_after_exit` in `native_macos` runs the macOS helper with `parent_state`. When a scenario differs from the expected result, repeat it with a debug build of the base commit, made the same way, before you call it a fault of this change.

- [ ] **Step 4: Restore.** Remove what the run installed, put the fixture folder and manifest of Step 1 back and compare them with the list, and compare the production manifest. Remove the test profile, the scheduled task and the run folder of both machines. Run `homepc session end` for each. Write `device-run.md` in this change folder with the commit, the engines' SHA-256, the versions of Windows, macOS and Chrome, and each result, without user names or paths of the user, and commit it: `docs(openspec): record the installer device run`.

## Pull request

The title is `refactor(installer): pay down the cognitive complexity`. The body holds `Closes raidenyn/veles-android#218`, the scores before and after, the runs of Tasks 5 and 6 and the entries under "Decided without you" in `brainstorm.md`.
