# Verification Report

**Change**: `cover-device-cases-with-tests`
**Checked head**: `eb0c17dcd809527dc356b2132a8b923ee333286a`
**Checked tree**: `95154a6c99688d2c037b7adbfe58bc4ed2c9be9a`
**Iteration**: `1`
**Verifier**: `Claude Sonnet 5.6, the apply session`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**: 54 items, 54 passed, 0 failed.

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

Every ticked box carries its evidence reference. Incomplete tasks: none.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| device-case-coverage | ✗ pending sync | New capability; the archive step adds it |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D1 table rows | tests, device reason, Android mark, known fault | Every check has a row; when a case is automated | none |
| D4 replay | an unanswered request fails unless the test says it stays open | Replay tests use recorded runs | none |
| D5 browser | waits for a state with a bound, no fixed wait | Tests run in CI without devices | none |
| D7 proof | one break per kind, in `evidence.md` | New tests notice broken product code | none |

**Drift warnings** (non-blocking):

- The row table in D3 is the plan's. After review, `coverage.json` differs from it in two rows: `damaged-trust-store` also names a unit test, and the macOS replay of `radio-links` uses `otp-257-radio-off/links-1` (the faulty record no longer counts for the second check). The table in the repository is the current one.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's receipts are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `dce049d3..eb0c17dc`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `node .agents/harness/verify-gate/cli.mjs run turn-end` | `repo-ship-flow` | passed | run after the record, this tree |
| Run on real devices | `repo-real-device-testing` | not required | no product code and no contract changed |

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — the design drift above; ready for the finalize artifact
- [ ] ❌ FAIL

**Next step**: the finalize artifact.

The apply review ran 2 rounds: round 1 found 2 high and 5 low findings, round 2 found 0 high and 3 low. One low of round 2 was fixed in the change folder. Left open, all low: `coverage.ts` accepts a test name that stands in a comment or a skipped test; `replacement.mjs` prints "serves the next port" before the next check shows it; five ending replays do not compare the number of connects with the record; on macOS the first code of `one-phone-fails` is sent before any failed try; the unit test of the damaged store cannot fail on its empty-codes assertion.
