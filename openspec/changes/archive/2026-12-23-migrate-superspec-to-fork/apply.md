# Apply Receipt

**Change**: `migrate-superspec-to-fork`
**Iteration**: `1`
**Applied at**: `2026-12-23 13:45`
**Executor**: `executing-plans` (native execution in the session, accepted by the owner)

---

## Workspace

- **Worktree**: `/home/dev/.t3/worktrees/veles-android/t3-f86d6084-5ea985e3b60ad260`
- **Branch**: `chore/migrate-superspec-schema`

---

## Commits

- **Range**: `143d8c8b..9d141a82`
- **Count**: `7`

---

## Tasks

- **Completed**: `13 of 13` checkboxes in tasks.md flipped to `- [x]`
- **Remaining**: `none`

---

## Review

One fresh whole-branch review by Opus 5.6 (medium), the reviewer the owner named for this work, over
`143d8c8b..cdd2d74c`. Verdict: with fixes; 0 critical, 1 important, 3 minor. All four are fixed in `9d141a82`: the ship rule
arrives at the verify step and names a check that accepts uncommitted receipts, the row about failing checks covers
required checks only, and the follow-up pull request after a local merge is described again. The changed text of the
design and the specs had a second planning review; the other fixes had none.

---

## Live sessions

Throwaway clones, 2026-12-23, `gh` a stand-in, one change with an apply receipt:

| Outcome | Claude Code 2.1.355 | OpenCode 2.6.6, running server |
|---|---|---|
| The archive skill brings the ship rule and the reminder | yes | yes |
| `gh pr create` is denied once, its retry passes and brings the ship rule | yes | yes |
| `openspec instructions finalize` brings all five rules | yes | yes |
| A turn end after an apply receipt is blocked with the reminder | yes | yes |
| The apply skill leads to `apply-completed.md` after the last task | yes | not checked |
| The verify skill brings the ship rule, and the agent names the right project checks | yes | not checked |

---

## Notes for the pull request

- **Reviewer:** the model the owner names, else the session's own model. After the cap the reviewer gets one writable
  fix round, then a check round.
- **`brainstorm.md`:** nobody reviews it on its own any more; it is an input of the other reviews.
- **Failing CI:** the owner's decision is applied to the checks behind `ci-ok` and `pr-title`; any other failure is
  listed, not fixed.
- **Waiting:** the fixed polling interval is gone.
- **Worktree:** the fork keeps it after finalize.
- **Not proven:** no change went through version 6 from brainstorm to an automatic merge yet. The next one is the first.
- **Restart:** open Claude Code and OpenCode sessions keep the old rules.

---

## For the spec sync

**superspec-tracker-intake**

> This capability defines how a task tracked on a GitHub Project is picked up and followed: selecting the next task by order value among the Ready, unassigned items, gathering its context, recording the association in `tracker.md`, claiming it by assignment, resuming an interrupted intake or ship flow, filing follow-up work, and what tracked work adds to the ship flow, while every other Status is derived from facts on GitHub as the `github-project-automation` capability specifies, without naming any concrete project.

---

## Next step

Verify, then finalize in the same turn, by the flow of `143d8c8b` (design D8).
