# Verification Report

**Change**: `move-agent-checks-onto-harness`
**Verified at**: `2026-12-23 07:37`
**Iteration**: `1`
**Verifier**: Claude Opus 5.6 (the implementing session), on top of the fresh whole-branch review

| Dimension | Status |
|---|---|
| Completeness | 17/17 tasks; 9 ADDED or MODIFIED requirements, 1 rename |
| Correctness | 9/9 requirements implemented; scenarios below that only CI can show are listed as warnings |
| Coherence | Design followed |

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

```text
items 34, passed 34, failed 0
```

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

Incomplete tasks: none.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| agent-guidance-layout | ✗ pending sync | synced once in the closeout |
| ci-pipeline | ✗ pending sync | synced once in the closeout |
| commit-conventions | ✗ pending sync | synced once in the closeout; holds the rename |
| hooked-rule-delivery | ✗ pending sync | synced once in the closeout |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D3 | hook uses `--file`, CI uses `--title` | commit-conventions, "Hook is more lenient than CI", "Git-generated title" | none; `test_commit_settings.py` pins both modes |
| D4 | the hook checks the Node version itself | "Node missing or too old", "Machine without Python" | none; `test_commit_msg_hook.py` |
| D5 | `pr-title` runs the base commit's validator | "PR edits the validator", "Base older than the tool" | none; the workflow script itself runs in the contract suite |
| D6, D7 | exact settings; what the veles script keeps | agent-guidance-layout, "Settings loosened", "Negative tests" | none |
| D8, D9 | where the lint and each tool's `check` run | ci-pipeline, "Instruction-file lint step", "New tool without a check step" | none |

**Drift warnings** (non-blocking): none.

### Acceptance evidence (design D12)

- Old against new on the final settings: 34 titles, no difference. 56 seeded agent-file violations: 55 caught by both,
  1 ("nested notice in the middle of a line") only by the new lint. The clean tree passes both.
- A changed byte in `tool.json` makes `check` of each of the four tools exit 1 and name the file.
- The `commit-guard` loop on a local range with one bad commit exits 1 and annotates only that commit; on this branch's
  own commits it exits 0. The contract suite now runs the same script.
- The updated gate in a live Claude Code session: a failing edit was reported, a ticked task ran the gate, a turn end ran
  the gate and blocked while a check could not run.
- `python3 -I scripts/verify.py --branch` on `a2881bf1`: every node passes except `web-extension.browser`, see the
  warnings. macOS, Windows and device entries report `NOT RUN` on Linux by design.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this report and the receipt are committed together)
- [ ] All related commits have been pushed: finalize pushes them

**Commit range**: `de101cef..a2881bf1`

---

## 6. Review Records (review gate)

| Artifact | Reviewer | Hash state | Open critical or high findings |
|---|---|---|---|
| brainstorm | custom (Opus 5.6, medium) | current | none |
| proposal | custom (Opus 5.6, medium) | current | none |
| design | custom (Opus 5.6, medium) | current | none |
| specs | custom (Opus 5.6, medium) | current | none |
| tasks | custom (Opus 5.6, medium) | current | none |
| plan | custom (Opus 5.6, medium) | current | none |

- [x] Every planning file has an approved record from every reviewer the record header lists
- [x] Every recorded hash — the file's own and each upstream file's — matches the file on disk
- [x] Every changed hash carries the note for its non-triggering edit
- [x] The recorded upstream set is the full upstream set
- [x] No critical or high finding is open

Failed items: none.

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS WITH WARNINGS — can proceed but note:
  1. `web-extension.browser` did not run locally: Playwright has no Chromium for this machine's Ubuntu release. No file
     under `web-extension/` changes; CI runs the test.
  2. The base-commit branch of `pr-title` and the live `commit-guard` can only be seen on GitHub: the first on this pull
     request, the second on its merge.
- [ ] ❌ FAIL

**Next step**: finalize: push, create the pull request, then the closeout.
