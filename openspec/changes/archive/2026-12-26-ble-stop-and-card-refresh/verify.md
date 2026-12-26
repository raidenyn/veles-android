# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `ble-stop-and-card-refresh`
**Checked head**: `5f38d45582737be495e0b88e2c18a7aebdd4904e`
**Checked tree**: `c5f23a71a7460831a31338eb1cf3af04b21bc3b1`
**Iteration**: `1`
**Verifier**: the apply session, with `openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
44 items, 0 invalid
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

6 of 6 ticked, each with its evidence reference.

**Incomplete tasks** (if any):

| Task | Reason incomplete | Blocks archive? |
|---|---|---|
| — | — | — |

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| ble-transport-hardening | ✗ pending sync | three added requirements; the archive step syncs them |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Hold | D1, D2: at the first CCCD write, once per link | the hold requirement; "Links of other apps stay untouched" | none |
| Turned away | D3: remembered until the write, also one that comes before the refusal is handled | "A central that was turned away learns it at setup" | none |

**Drift warnings** (non-blocking):

- None

Requirement mapping: all three are in `SharingGattServer.kt` (`holdLink`, `endDismissed`, `endIfRefusedLater`,
`holdUnlessDismissed`, `disconnect`), with cases in `SharingGattServerTest` and the two-phone runs.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range** (if known): `90504d3..5f38d45`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| verify gate `turn-end` | `repo-ship-flow.md` | passed | run after the record |
| Unit tests, `spotlessCheck`, `detekt` | `android/AGENTS.md` | passed | `./gradlew testDebugUnitTest spotlessCheck detekt`, run after the record |
| Device run | `repo-real-device-testing.md` | passed | the four two-phone cases and `RecheckEffectTest` (3 of 3) on a OnePlus 6T and a OnePlus 10 Pro, from the `android/` sources of `cfeec46`, which the checked tree holds unchanged; the records of this run were replaced by those of `0a7a136`, below |
| Desktop run | `tasks.md` 3.2 | passed | Windows with Chrome, from `f9c01af`; [evidence](../../../../docs/evidence/ble-link-release/f9c01af/desktop.md). The later changes are in the handling of CCCD writes longer than 2 bytes or ahead of a refusal, which this run does not send |

---

After the head review, which is outside this iteration, `SharingGattServer` changed once more (`0a7a136`). The unit tests,
`spotlessCheck`, `detekt`, the four two-phone cases and `RecheckEffectTest` passed on it:
[evidence](../../../../docs/evidence/ble-link-release/0a7a136/).

## Overall Decision

- [x] ✅ PASS — no CRITICAL issue, failed `openspec validate`, uncommitted code, changed checked tree, failed or unverified required check, warning or unverified check; ready for the finalize artifact
- [ ] ⚠️ PASS_WITH_WARNINGS
- [ ] ❌ FAIL

**Next step**:

Finalize.
