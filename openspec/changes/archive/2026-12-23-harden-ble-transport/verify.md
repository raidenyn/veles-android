# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `harden-ble-transport`
**Checked head**: `e975a5c5b251128fb891f9a117e63b5cc74e9d37`
**Checked tree**: `d5262f46dd122d40d3ec362c628b50acdf626a09`
**Iteration**: `1`
**Verifier**: the applying session (Claude Sonnet 5.6), by openspec-verify-change

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
33/33 passed
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

20 of 20, each with an evidence reference.

**Incomplete tasks** (if any):

| Task | Reason incomplete | Blocks archive? |
|---|---|---|
| — | — | — |

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| ble-transport-hardening | ✗ pending sync | new capability; the archive step adds it |
| ble-sharing-availability | ✗ pending sync | one modified requirement; the archive step merges it |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D1 | receiver not exported | Least-privilege Bluetooth state receiver | none |
| D2 | registry erases waiting copies | Waiting callback copies are erased on close | none |
| D5 | exact permission list | Exact release permission set | none |
| D8 | tear down when the adapter is off | scenarios "No advertisement outlives the service", "Stop while the adapter turns off" | none |

**Drift warnings** (non-blocking):

- D7 expects the central to see the disconnect in P1. With "Bluetooth scanning always on" it did not (attempts 1 and 3); with it off it did (attempts 2 and 4). No spec requirement asks for it. Owned by #208.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range** (if known): `0ef35e76..e975a5c5`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| verify gate `turn-end` | repo-ship-flow | passed | run after the record, on the checked tree |
| two-phone run | repo-real-device-testing | accepted with limits | `docs/evidence/otp06-hardening/adjudication.md`, run at `8567015a`; `git diff 8567015a e975a5c5 -- android rust web-extension protocol native-bridge` is empty, so the product tree is the same |

The two-phone cases do not cover a Stop tapped while the adapter turns off, or a late advertising success; unit tests do.

---

## Overall Decision

- [ ] ✅ PASS — no CRITICAL issue, failed `openspec validate`, uncommitted code, changed checked tree, failed or unverified required check, warning or unverified check; ready for the finalize artifact
- [x] ⚠️ PASS_WITH_WARNINGS — none of the FAIL causes, but warnings or checks not required reported as not verified: `the D7 expectation on the central's disconnect with scan-only mode on (#208)`; ready for the finalize artifact
- [ ] ❌ FAIL — CRITICAL issue, failed `openspec validate`, uncommitted code, a changed checked tree, or a required project check that failed, is absent or was produced for another tree: `<which>`

**Next step**:

The finalize artifact.
