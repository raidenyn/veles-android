# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `otp-19-multi-peer-isolation`
**Checked head**: `c893130222b3ef45d01de3b92f184de7ea7a17bb`
**Checked tree**: `601d5d90e560d75cdecf2460ed4b1a70089ed42f`
**Iteration**: `1`
**Verifier**: the apply session (claude-sonnet-5-6); code reviewed by separate claude-opus-5-6 children, rounds 1 to 3

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
43 items, 0 invalid
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

16 of 16, each with its evidence reference.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| multi-peer-isolation | ✗ pending sync | new; the archive creates it |
| chrome-connector-page | ✗ pending sync | synced at archive |
| connections-screen | ✗ pending sync | synced at archive |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Debug traces | size, SHA-256 and time for each handle, bounded | "Evidence tools stay out of releases" | none |
| Profiles | best effort, documented | "Limits and best-effort use are documented" | none |
| Phone-scoped failures | note on the phone's row, no page-wide failure | "An error about one phone stays with that phone" | none |

**Drift warnings** (non-blocking):

- `brainstorm.md` and `plan.md` name 256 waiting sends; the code and the document say 128.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `a0f141b..c893130`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `verify-gate run turn-end` | `repo-ship-flow.md` | passed | run after the record on this tree |
| Real Android phones and real Chrome | `repo-real-device-testing.md` | run; see the warnings | `docs/evidence/otp19-multi-peer/`: app and hosts at `d777bc8`; the later code change, the extension's `88e8cca`, on Windows Chrome with both phones. Code is unchanged since `88e8cca` |

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — expected results the physical runs did not meet, and what stays unproven
- [ ] ❌ FAIL

Warnings (details in the evidence folder's `adjudication.md` files):

- Windows does not reconnect by itself after Bluetooth returns, and after sharing restarts the phone must be chosen
  again; filed as #241.
- Background copy and Bluetooth off were not observed on macOS.
- The ninth client was checked with seven debug-occupied slots, not eight real computers.
- The fix of `88e8cca` was exercised by one complete run.

**Next step**: finalize.
