# Verification Report

**Change**: `cover-android-device-cases-with-tests`
**Checked head**: `df025d7acb628580ce2c5d109ab9c180eeace9cf`
**Checked tree**: `261de228741e921996050904ed534089edf35261`
**Iteration**: `1`
**Verifier**: claude-sonnet-5-6, the apply session

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
55 items, 55 passed, 0 failed
```

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]` (11 of 11, each with its evidence reference)

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| `device-case-coverage` | ✗ pending sync | synced at archive |
| `android-standalone-build` | ✗ pending sync | synced at archive |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D3 state before, action, state after | emulator tests assert the state first and wait with a bound | "An emulator test of the app runs outside its process" | none |
| D5 the record as a test input | declared input of the unit tests, one more path outside `android/` | "The Android build reads a closed list of paths outside `android/`" | none |
| D4 the table | the mark `android` is gone | "Every check of a device case has a row" | none |

**Drift warnings** (non-blocking): None

Suggestions, the deferred low findings of the whole-branch review (listed in `brainstorm.md`):

- `docs/android.md` does not name `:system-tests` in its list of included modules.
- The emulator tests put back the two global settings they change. They leave the app's permissions and listener access granted and sharing on, which this report reads as state of the app, not as settings of the emulator.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `96c0b0fa..df025d7a`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `verify-gate` `turn-end` | the ship flow of `master` | passed | run after the record, for this tree |
| Run on real devices | `repo-real-device-testing` | not needed | no product code and no contract changes |

Not required at this step, for context: the full unit and emulator runs of `evidence.md`.

---

## Overall Decision

- [x] ✅ PASS — no CRITICAL issue, failed `openspec validate`, uncommitted code, changed checked tree, failed or unverified required check, warning or unverified check; ready for the finalize artifact
- [ ] ⚠️ PASS_WITH_WARNINGS
- [ ] ❌ FAIL

**Next step**:

The finalize artifact.
