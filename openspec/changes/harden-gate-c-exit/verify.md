# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `harden-gate-c-exit`
**Checked head**: `389d669f2caaf1d73db4ffb8703b851607b2067c`
**Checked tree**: `533a3b94d323b56122325bf462140ec7b3b4fc0f`
**Iteration**: `1`
**Verifier**: `claude-sonnet-5-6, the implementing session`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
47 items (1 change, 45 specs, 1 config), 47 passed, 0 failed
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

48 of 48, each with an evidence reference. Task 8.5's five spec pages are written at archive time, as its box says.

| Task | Reason incomplete | Blocks archive? |
|---|---|---|
| — | — | — |

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| `gate-c-evidence-matrix`, `hostile-input-campaigns`, `local-otp-notification`, `protocol-limit-conformance`, `sensitive-data-containment` | ✗ pending sync | new; created by archive |
| `ble-transport-hardening`, `chrome-connector-page`, `multi-peer-isolation`, `protected-record-session`, `spake2-enrollment-exchange`, `trust-activation-recovery` | ✗ pending sync | deltas to existing specs; applied by archive |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D1 key erasure | watchdog and `eraseNow` after a link loss or explicit ending | `protected-record-session` | handler-driven removal, see below |
| D4 backup and logs | exclusions and log restrictions | `sensitive-data-containment` | none |
| D6a incomplete records | which refusals delete | `trust-activation-recovery`, `spake2-enrollment-exchange` | none |
| D11 matrix | row statuses and evidence | `gate-c-evidence-matrix` | none |

**Drift warnings** (non-blocking):

- D1 does not say that a removal still being answered by a handler step gets no early erasure
  (`closePeerAfterReply`), and keeps its keys until the reply is sent. It is not a disconnect that somebody asked for.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `d688846..389d669`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| Verify gate `turn-end` | repo ship flow | passed | `node .agents/harness/verify-gate/cli.mjs run turn-end`, this tree |
| Real-device run of changed behaviour | `repo-real-device-testing` | done for the tree's product code, with limits | Gate C runs on `7707b4f1`; `after-the-runs.md` for the review fixes |

The review fixes changed six Android files after the Gate C runs. On a phone only sharing start and stop and a pairing
window cancel ran on the new build; session endings, removal and revocation are proven by unit tests only. The owner
decided on 2026-12-27 not to run the Gate C rows again. Connected tests ran locally on an API 37 emulator only, where 74
of 121 fail inside Espresso; CI runs them on API 33.

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — design D1 drift on the handler-driven removal; the review fixes have only a partial device run; `ready for the finalize artifact`
- [ ] ❌ FAIL

**Next step**:

Finalize.
