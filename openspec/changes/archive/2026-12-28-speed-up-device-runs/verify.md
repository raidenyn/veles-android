# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `speed-up-device-runs`
**Checked head**: `31b72def5de93aefb298c3937a83e96f318c15e9`
**Checked tree**: `e1362a4eb7aed7683138ce70708bd6500280ba74`
**Iteration**: `1`
**Verifier**: the session, Claude Opus 5.6, with `openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
52 items, 52 passed, 0 failed
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

24 of 24, each with its evidence reference.

| Task | Reason incomplete | Blocks archive? |
|---|---|---|
| — | — | — |

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| `owner-device-input` | ✗ pending sync | new capability, the archive creates it |
| `device-case-runs` | ✗ pending sync | new capability, the archive creates it |
| `real-device-testing` | ✗ pending sync | two requirements added, two modified; the archive step also replaces the Purpose |
| `hooked-rule-delivery` | ✗ pending sync | one requirement modified |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D3 waiting for a state | `waitFor` with a clock, exact code on the page | *Cases wait for the observed state* | none |
| D5 rehearsal | real steps, short fixed waits, identity of the setup | *Rehearsal goes through every step without the long waits*, *Long run needs a passed rehearsal* | none |
| D6 and D7 hold and restore | hold first, then recover, opposites noted before a change | *One run at a time holds a device*, *Outside changes are put back* | none |
| D8 owner-input page | checklist, standing answers, comment of the owner | `owner-device-input` | none |
| D10 comparison | same checks, both durations | *Converted cases were compared on real devices* | none |

**Drift warnings** (non-blocking):

- The order in `run.ts` (recover before the browser is reached, refuse after it) has no unit test of its own. The parts have tests, and the two `kill -9` checks on Windows show the recovery.
- A message in a quiet window, a refused long run and a change that cannot be put back are shown by unit tests, not on devices.
- On macOS nothing ran again after the review fixes, by the owner's decision. Three rehearsals there are not valid.
- Two cases fail and stay in the set, each with an issue.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range** (if known): `763830809f..31b72def5d`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| Verify gate, `turn-end` | `repo-ship-flow` | passed | `node .agents/harness/verify-gate/cli.mjs run turn-end`, run after the record |
| Extension tests, typecheck, lint | `web-extension/AGENTS.md` | 2106 passed, 3 skipped; both pass | run after the record |
| Complexity | `repo-cognitive-complexity` | passed | `verify/complexity/cli.py check`, run after the record |
| Real device run | `repo-real-device-testing` | the change touches no contract with devices; the tool itself ran on two phones, Windows and macOS | `docs/evidence/device-runs/`; after the last device run only the `checks` text of one case changed in the tool's folder |

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — none of the FAIL causes, but the four drift warnings of section 4; ready for the finalize artifact
- [ ] ❌ FAIL

**Next step**:

The finalize artifact.
