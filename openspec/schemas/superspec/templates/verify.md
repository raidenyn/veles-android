# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `<change-name>`
**Checked head**: `<git rev-parse HEAD in the apply worktree at the record>`
**Checked tree**: `<checked tree (references/checked-tree.md) at the record>`
**Iteration**: `<integer; copy from apply.md>`
**Verifier**: `<who / which agent>`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [ ] All items `"valid": true`

**Result**:

```text
<summary of the openspec validate --all run made after the record>
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [ ] All `- [ ]` have been changed to `- [x]`

**Incomplete tasks** (if any):

| Task | Reason incomplete | Blocks archive? |
|---|---|---|
| — | — | — |

---

## 3. Delta Spec Sync State

Compare each `openspec/changes/<name>/specs/` capability with `openspec/specs/<capability>/spec.md`:

| Capability | Sync status | Notes |
|---|---|---|
| — | ✓ synced / ✗ pending sync / N/A | — |

---

## 4. Design / Specs Coherence Spot Check

Spot-check `design.md` decisions against `specs/*.md`:

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| — | — | — | — |

**Drift warnings** (non-blocking):

- <list if any; otherwise write "None">

---

## 5. Implementation Signal

- [ ] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [ ] Checked tree computed again after the checks equals the recorded one

**Commit range** (if known): `<from-sha>..<to-sha>`

---

## 6. Project Checks

The checks the repository documents as required for the change, each for the checked tree (none documented: say so).

| Check | Required by | Result | Source |
|---|---|---|---|
| — | — | — | — |

`Missing prerequisite: <what> — <recovery action>` when a required check cannot run.

---

## Overall Decision

- [ ] ✅ PASS — no CRITICAL issue, failed `openspec validate`, uncommitted code, changed checked tree, failed or unverified required check, warning or unverified check; ready for the finalize artifact
- [ ] ⚠️ PASS_WITH_WARNINGS — none of the FAIL causes, but warnings or checks not required reported as not verified: `<list>`; ready for the finalize artifact
- [ ] ❌ FAIL — CRITICAL issue, failed `openspec validate`, uncommitted code, a changed checked tree, or a required project check that failed, is absent or was produced for another tree: `<which>`

**Next step**:

<describe the next action>

> **Convergence loop reminder**: PASS or PASS_WITH_WARNINGS → the finalize artifact. FAIL → follow the convergence procedure: fix code, a `Missing prerequisite:` line waits, a `revision pending:` reason finishes the revision; then the receipt (next iteration) and verify again. Iteration > 5 → stop and report to the user.
