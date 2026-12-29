# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `steady-crash-restart-test`
**Checked head**: `4f46b036744328383a361c2cb1ac7335a03eaf71`
**Checked tree**: `598e3273b48d0323f43e6962f7c4441b0d2d63d2`
**Iteration**: `1`
**Verifier**: Claude Sonnet 5.6, the implementing session

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
58 items, none invalid
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

All 8 tasks are ticked, each with its evidence reference.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| device-case-coverage | ✗ pending sync | 1 added and 2 modified requirements; synced at archive |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Memory level | normal before the force-stop of the setup | "All these tests SHALL run with a normal memory level" | none |
| Exemption | 120 s, the crash test only | "for a limited time and in no other test" | none |
| Switch | tapped only while off, state read again | "MUST NOT tap a switch" unless it read the state | none |
| Failure message | process events from `processRecord()` | "prints the last things that Android did" | none |

**Drift warnings** (non-blocking):

- The low findings of the whole-branch review stay: a run that was killed can leave an exemption for up to 120 s, which the next setup does not clear; the results of the two state commands are not checked.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range** (if known): `088187b5..4f46b036`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| Verify gate `turn-end` | `repo-ship-flow` | passed | `node .agents/harness/verify-gate/cli.mjs run turn-end`, after the record |
| Automated tests of the behaviour (`:system-tests` on an API 33 emulator) | `repo-real-device-testing` | 4 of 4 passed on three wiped emulators | `evidence.md`, at 7113e5c1; no code changed since |
| Run on real devices | `repo-real-device-testing` | not required | the change touches no contract with real devices and no behaviour of a device case |

---

## Overall Decision

- [x] ✅ PASS — no CRITICAL issue, failed `openspec validate`, uncommitted code, changed checked tree, failed or unverified required check, warning or unverified check; ready for the finalize artifact
- [ ] ⚠️ PASS_WITH_WARNINGS
- [ ] ❌ FAIL

**Next step**:

The finalize artifact.
