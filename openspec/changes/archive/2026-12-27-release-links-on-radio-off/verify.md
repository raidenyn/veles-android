# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `release-links-on-radio-off`
**Checked head**: `8035f170917ed9332777753462ff961997ffde2f`
**Checked tree**: `170889b7000ef8f3b0f740eb4ce40e9e3863a89f`
**Iteration**: `1`
**Verifier**: the session, Claude Sonnet 5.6, with `openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
46 items, 0 invalid
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

10 of 10, each with its evidence reference.

| Task | Reason incomplete | Blocks archive? |
|---|---|---|
| — | — | — |

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| `native-link-release` | ✗ pending sync | new capability; no `openspec/specs/native-link-release/` yet, the archive creates it |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D1 ledger of state callbacks | a loss counts only after the connect was issued | *A radio power-off releases the links it ended* | none |
| D3 release accepts the power loss | disconnect acknowledgement or power loss; a refused disconnect waits | *A link is released only by a native completion*, scenario *The callback comes after the disconnect request was refused* | none |
| D4 what the worker holds | a connect never issued holds nothing | *A connect that was never issued reserves nothing* | none |

**Drift warnings** (non-blocking): None

Scenario coverage: the portable rule of every release scenario has a test in `native-bridge/host/tests/macos_link.rs`; the
two *Phones come back* scenarios are the Mac runs. The refusal inside the dispatch queue of `bluest` (radio already off)
compiles only for macOS and has no test of its own; `held_kind_follows_the_table` covers what follows from it, and the
refusal itself was read in review.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range** (if known): `a8f52b4..fed2b77`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| Verify gate, `turn-end` | `repo-ship-flow` | passed | `node .agents/harness/verify-gate/cli.mjs run turn-end`, run after the record |
| Real device run | `repo-real-device-testing` | four runs passed: macOS 26.5.2, Chrome, two Android phones | `docs/evidence/otp-257-radio-off/`, host at `0d1b28b`; `git diff 0d1b28b 8035f17` changes no product code, only a README under `native-bridge/` |

---

## Overall Decision

- [x] ✅ PASS — no CRITICAL issue, failed `openspec validate`, uncommitted code, changed checked tree, failed or unverified required check, warning or unverified check; ready for the finalize artifact
- [ ] ⚠️ PASS_WITH_WARNINGS
- [ ] ❌ FAIL

**Next step**:

The finalize artifact.
