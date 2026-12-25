Planning: detailed

# Native Bridge Packaging Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the three functions of the Native Messaging packaging scaffold above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of reads and refusals stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `fb80cc0` and is kept in `patches/`.

**Tech Stack:** Node 22 or later, TypeScript, vitest. `compare-tar.mjs` uses `stripTypeScriptTypes` of `node:module` (Node 22.13 or later) and prints an experimental warning.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion of a test is changed or removed.
- Never regenerate, replace or commit a signing key.
- Run commands from the repository root.

## Review Focus

The comparisons cover the first four and the existing suite covers the last. Check each in the review of its task.

- A path of more than 100 bytes with non-ASCII characters: the bounds count bytes, and the first valid split is taken.
- A path without a valid split, or a symlink target of more than 100 bytes: packaging stops with the same text.
- An empty file, or one whose size is a multiple of 512: no extra block is written.
- A damaged or cut archive in the reader: the same entries as before.
- An archive header with an owner, group or device: the metadata test fails and names the entry.

## Order and intermediate states

Tasks 1 and 2 each take their own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. Task 1 comes first, so that the unchanged tests prove it. The branch passes all checks after every task. Task 3 changes no code unless it finds a fault.

To apply a patch, run `git apply openspec/changes/pay-down-native-bridge-packaging-complexity/patches/<name>`. When one does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request.

Install once: `python3 -I verify/complexity/cli.py install` and `(cd native-bridge && npm ci)`.

**Check commands**, where `P` is `openspec/changes/pay-down-native-bridge-packaging-complexity/patches`:

```bash
P=openspec/changes/pay-down-native-bridge-packaging-complexity/patches
(cd native-bridge && npm run format:check && npm run lint && npm run typecheck && npm test)
node $P/compare-tar.mjs fb80cc0
bash $P/compare-package.sh fb80cc0
python3 -I verify/complexity/cli.py check --full
```

Expected: 90 tests pass; `equal: createTar {"ok":7695,"refused":12305}, readTar {"ok":15390,"refused":0}`; `equal: SHA256SUMS veles-native-bridge-0.1.0.tar.gz veles-native-bridge-0.1.0.tar.gz.sha256`; `complexity: PASS`. The test count and the version in the file names follow `master` when it moved. When `master` itself changed `createTar` or `readTar`, compare with the merge base instead of `fb80cc0`.

---

### Task 1 (tasks.md 1.1): Split the archive writer

**Files:**
- Modify: `native-bridge/scripts/package.mjs`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-package.patch`

**Interfaces:** `createTar(entries)` keeps its name and result. Produces, private to the file:

| Function | Does |
|---|---|
| `tarEntryData(entry)` → `Buffer` | the bytes to archive; empty for a directory or symlink |
| `splitUstarPath(rel)` → `{ name, prefix }` | the USTAR split, or the "tar entry name too long" error |
| `tarTypeflag(kind)` → `'0'`, `'5'` or `'2'` | the entry type |
| `writeTarLinkname(header, abs)` | the symlink target, or the "tar symlink target too long" error |
| `writeTarChecksum(header)` | the checksum over the finished header |
| `tarHeader(entry, size)` → `Buffer` of 512 bytes | the whole header |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Order of `createTar`" and "Path split" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the line of `createTar`.
- [ ] **Step 3: Run the check commands.** Expected: the results above.
- [ ] **Step 4: Commit** the two files: `refactor(native-bridge): split the macOS archive writer`.

### Task 2 (tasks.md 1.2): Split the archive reader and the metadata test

**Files:**
- Modify: `native-bridge/test/archive-reader.ts`, `native-bridge/test/package-extraction.test.ts`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-tests.patch`

**Interfaces:** `readTar(gzBuffer)` and `TarEntry` stay. Produces, private to each file:

| File | Function | Does |
|---|---|---|
| `archive-reader.ts` | `readTarHeader(header)` → `{ path, typeflag, mode, size, mtime, linkname }` | the fields of one header |
| `archive-reader.ts` | `readTarPath(header)` → `string` | the name with its USTAR prefix |
| `archive-reader.ts` | `readOctal(header, start, len)` → `number` | an octal field, 0 when it is empty |
| `package-extraction.test.ts` | `headerOctal(header, start, end)` → `number` | an octal field of the raw header |
| `package-extraction.test.ts` | `expectFixedTarHeader(header)` | the six assertions on owner, group and device |

- [ ] **Step 1: Apply the patch** and compare it with the rules "`readTar`" and "Metadata test" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the lines of `readTar` and of the metadata test.
- [ ] **Step 3: Run the check commands.** Expected: the results above.
- [ ] **Step 4: Prove that the test still guards.** In `package.mjs`, change `'0000000\0', 108` to `'0000001\0', 108`, and run `(cd native-bridge && npx vitest run test/package-extraction.test.ts -t "pins fixed tar")`. Expected: FAIL with `uid must be 0`. Take the edit back with `git checkout -- native-bridge/scripts/package.mjs`.
- [ ] **Step 5: Commit** the three files: `test(native-bridge): split the tar reader and the metadata test`.

### Task 3 (tasks.md 2.1): Prove the final code

- [ ] **Step 1: Run the check commands** on the committed code. Expected: the results above, and `grep native-bridge/scripts/package.mjs verify/complexity/baseline.tsv` and `grep native-bridge/test/ verify/complexity/baseline.tsv` print nothing.
- [ ] **Step 2: Run the gate** `node .agents/harness/verify-gate/cli.mjs run task-end` in the background and wait for it, with everything committed. Expected: no `FAIL` and no unexpected `NOT RUN`.
- [ ] **Step 3: Record for the pull request:** the comparison results, and that no device or Chrome run was made because the packaged bytes are equal.
