Planning: detailed

# Supply-Chain Verifier Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 17 functions of the supply-chain verifier and its tests above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of the checks stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `d9acdfb` and is kept in `patches/`.

**Tech Stack:** Node.js standard library, `node:test`.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion of a test is changed or removed.
- Exit codes stay 0 (match), 1 (mismatch) and 2 (usage or environment).
- Run commands from the repository root. File names below are relative to `verify/`.

## Review Focus

The random comparison in `brainstorm.md` covered all five; the existing tests cover part of them. Compare each with `design.md` in the review of its task.

- A script hides a download in a string, after a comment that never ends or behind an escaped quote: the scan judges it as before.
- A registry source has a checksum file that holds `null`: the check fails and does not skip the source.
- Two problems exist at once: the same one as before is reported.
- An SBOM leaves out a package that shares its name and version with one from another source: it is rejected.
- A workflow is changed in two places that break two rules: the contract names the same rule as before.

## Order and intermediate states

Tasks 1 to 3 each take their own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. They touch different files, so the branch passes all checks after every task. Task 3 comes last, so that Tasks 1 and 2 are proved by unchanged tests. Task 4 changes no code unless it finds a fault.

To apply a patch, run `git apply openspec/changes/pay-down-supply-chain-complexity/patches/<name>`. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request.

Once, before Task 1, run `npm ci --ignore-scripts --prefix verify` and `./gradlew verifyCargoCyclonedx`: without them one test fails and one is skipped.

**Check commands of Tasks 1 to 3:**

```bash
node --test verify/test/*.test.mjs
python3 -I verify/complexity/cli.py check --full
```

Expected, the **base result**: 119 tests, all pass, none skipped; `complexity: PASS`.

---

### Task 1 (tasks.md 1.1): Split the policy checks

**Files:**
- Modify: `check-cargo-build-scripts.mjs`, `check-npm-install-scripts.mjs`, `check-remote-code.mjs`, `check-vendored-patches.mjs`, `lib/checksum-manifest.mjs`, `complexity/baseline.tsv`
- Patch: `patches/1-policy-checks.patch`

**Interfaces:** the exported functions keep their names, parameters and results. Produces, private to each file:

| File | Function | Taken from |
|---|---|---|
| `check-cargo-build-scripts.mjs` | `readChecksum(source)` → parsed file or `undefined`; `isReviewedException({ source, entry, checksum, policy })` → bool, `false` for a harmless script | `verifyCargoBuildScripts` |
| | `runCargo(repository, manifests, args, label)`, `readLockedPackages(repository, manifests)` → Map, `registrySources(registry)` → list, `verifyLockedArchives({ lockedPackages, sources, cache, policy })` | `main` |
| `check-npm-install-scripts.mjs` | `readLifecyclePackage({ root, path, entry, policy })` → `{ pkg, fileBytes }` | `verifyNpmInstallScripts` |
| `check-remote-code.mjs` | `stringEnd(text, start)` → index after the string; `commentAt(text, start)` → `{ end, kept }` or `null`; `withoutComments(text, { string, block })` | the two comment strippers |
| | `executableText(path, text)`, `executedCommands(text)` → list, `forbiddenReason(path, text)` → text or `null` | `scanRemoteCode` |
| `check-vendored-patches.mjs` | `readTreeManifest(vendor)` and `hashVendoredTree(vendor)` → Map of path to hash | `verifyTreeManifest` |
| | `verifyReverseApply(vendor, rows)`, `verifyUpstreamChecksum(repository, notes)` → the checksum, `verifyCrateMetadata(vendor)`, `verifyHostUsesVendoredCrate(repository)` | `verifyVendoredPatches` |
| `lib/checksum-manifest.mjs` | `parseRecord(line)` → `{ digest, path }` | `parseStandardManifest` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Order", "Comment strippers", "Remote code scan", "Cargo build scripts", "Npm install scripts" and "Vendored crate" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the nine lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the six files: `refactor(verify): split the supply-chain policy checks`.

### Task 2 (tasks.md 1.2): Split the SBOM verifier

**Files:**
- Modify: `verify-sboms.mjs`, `complexity/baseline.tsv`
- Patch: `patches/2-sbom-verifier.patch`

**Interfaces:** the exported functions keep their names, parameters and results. Produces, private to the file:

| Function | Taken from |
|---|---|
| `isDevOnlyEdge(dep)` → bool, `shippedPackageIds(nodes, workspaceMembers)` → Set | `cargoDevOnlyPackages` |
| `assertPathPackagesDistinct(lockPackages, metadataPackages)`, `requiredComponent(pkg, group, metadataPackages, manifestDir)` → purl or entry object, `pathDirectory(pkg, label, metadataPackages)`, `gitRevision(source, label)` | `selectShippedCargoComponents` and its callback |
| `listSboms(directory, expectedRoots)` → file names, `readSbom(directory, file, root)` → parsed SBOM, `assertRootIdentity(bom, file, expectedRoot)`, `assertLockComponent(entry, { refs, purls, file, root })`, `assertDependencyRefs(dependencies, refs, file)` | `validateSboms` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Order" and "SBOMs" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the four lines of `verify-sboms.mjs`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(verify): split the SBOM verifier`.

### Task 3 (tasks.md 2.1): Split the workflow contract tests

**Files:**
- Modify: `test/workflow-contracts.test.mjs`, `complexity/baseline.tsv`
- Patch: `patches/3-workflow-contract-tests.patch`

**Interfaces:** the four functions keep their names, parameters and results. Produces:

- From `flowValues`: `skipWhile(line, index, pattern)` and `flowValueEnd(line, index)` → index; `flowKey(line, index)` → `{ name, end }` or `null`; `flowMappingValues(line, index, wantedKey)` → list.
- From `assertReleaseBuildCaller`: `assertReleaseBuildProducer(source, job, { file, artifact, label })`.
- From `assertPublishReleaseCaller`: 22 functions `assertPublish…(source)`, called in the old order. Their helpers are `assertPublishJobGuard(source, job)`, `assertPublishBuildCaller(source, job)`, `publishJobRuns({ source, ancestry, plan }, job, overrides)` → bool, `assertPublishPlanSelection(context)` and `assertPublishFailureStops(context)`.

- [ ] **Step 1: Apply the patch** and compare it with the rules "Order" and "Flow mappings" in `design.md`. Check that every assertion that leaves a function arrives in another one: `grep -c 'assert\.' verify/test/workflow-contracts.test.mjs` prints 935 before and after.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the four lines of this file.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `test(verify): split the workflow contract checks`.

### Task 4 (tasks.md 3.1): Prove it on this repository

- [ ] **Step 1: Check the baseline.** `grep '^verify/' verify/complexity/baseline.tsv` prints nothing. Run the check commands once more. Expected: the base result.
- [ ] **Step 2: Prepare the real input.** Run `npm ci --ignore-scripts --prefix <folder>` for `web-extension`, `native-bridge` and `protocol`, then `verify/generate-sboms.sh`. Expected: six files in `build/sbom/`. Everything these commands write is ignored by git.
- [ ] **Step 3: Run the old and the new checkers.** Extract the old ones with `git archive $(git merge-base origin/master HEAD) verify | tar x -C <new temporary folder>`, where `/tmp` has no room use a folder on another disk. Create `build/verification/supply-chain/`. From the repository root run `verify-sboms.mjs`, `check-vendored-patches.mjs`, `check-npm-install-scripts.mjs`, `check-remote-code.mjs` and `check-cargo-build-scripts.mjs` with `node`, first the old copy of each and then the new one, and keep the reports of each round. Expected: no output and exit code 0 ten times, and no difference between the two sets of reports.

`check-remote-code.mjs` writes its list of files from the working tree, so both rounds must see the same tree. Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says. CI runs `verify/verify-supply-chain.sh` as a whole.
