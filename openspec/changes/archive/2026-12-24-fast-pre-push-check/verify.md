# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `fast-pre-push-check`
**Checked head**: `25368143f0955eea5a16829cf02b22c838a3d9ca`
**Checked tree**: `94efe55ac4cb263b8fcc6674dd084fa893f46c1d`
**Iteration**: `1`
**Verifier**: `the session agent (Claude Opus 5.6), openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
items 36, passed 36, failed 0 (change 1, spec 34, config 1)
```

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

6 of 6, each with its evidence reference.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| `affected-node-verification` | ✗ pending sync | 4 modified requirements |
| `verification-stop-hook` | ✗ pending sync | 2 modified requirements |
| `agent-guidance-layout` | ✗ pending sync | 1 modified requirement |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D1 | the three slow commands are `test` without `related` | One command table, "Slow check left to CI" | none |
| D2 | `push_run` reads passes, the clean-checkout refusal stays | The push check runs on a clean checkout, "Remembered pass is reused", "Untracked file" | none |
| D3 | the key says whether git tracks a changed path, version 2 | Remembered passes, "Untracked file committed" | none |
| D4 | files of other nodes are declared as inputs | Remembered passes, "File of another node edited" | none |

**Drift warnings** (non-blocking):

- None

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `0dae891f..25368143`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `node .agents/harness/verify-gate/cli.mjs run turn-end` | the repository's ship-flow rule | passed, 6.3 s | run on this tree after the record |
| Device, emulator or Chrome run | the repository's real-device rule | exempt | only check tooling and docs change; no app, extension or shared code |

---

## Overall Decision

- [x] ✅ PASS

**Next step**:

The finalize artifact.
