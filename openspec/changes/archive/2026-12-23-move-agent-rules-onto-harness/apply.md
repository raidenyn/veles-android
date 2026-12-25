# Apply Receipt

**Change**: `move-agent-rules-onto-harness`
**Iteration**: `1`
**Applied at**: `2026-12-23 11:42`
**Executor**: `executing-plans` (native execution in the session, accepted by the owner)

---

## Workspace

- **Worktree**: `/home/dev/.t3/worktrees/veles-android/t3-f86d6084-5ea985e3b60ad260`
- **Branch**: `chore/move-agent-rules-onto-harness`

---

## Commits

- **Range**: `3e1d2197..5a07ca69`
- **Count**: `10`

---

## Tasks

- **Completed**: `23 of 23` checkboxes in tasks.md flipped to `- [x]`
- **Remaining**: `none`

---

## Review

One fresh whole-branch review by Opus 5.6 (medium), the reviewer the owner named for this change, over
`3e1d2197..b3c3e2b8`. Verdict: ready to merge; 0 critical, 0 important, 7 minor. Six are fixed in `5a07ca69`; the fixes
themselves had no second review. Deferred: `RunOutcome.problems` in `scripts/verify.py` is read only by tests.

---

## For the spec sync

The Purpose texts of three main specs still describe the deleted engine and hook mode. A delta cannot carry a Purpose
change, so the sync at archive replaces them with these texts:

**hooked-rule-delivery**

> Deliver agent rules at the moments they apply instead of loading them at session start, and deliver them again after a conversation is summarized, through the agent harness hooks in Claude Code and OpenCode, so that a rule costs no context until it is needed and is not forgotten in a long session. A one-line pointer per rule stays always on as the fallback for tools without hooks. This capability covers this repository's rules with their moments and gates, the proof a push needs, the finalize reminder, the pointer block, the hook wiring, the live acceptance and the documentation; how the engine works belongs to the harness tools.

**verification-stop-hook**

> Run the affected nodes' checks in the active checkout when an agent ticks a task, ends a turn or prepares a push, through the two levels of the agent harness verify gate. This capability covers the levels and their limits, the remembered passes keyed on everything that decided a result, the timeout, process-group and contention rules, and the known limits; the blocks and notices belong to the gate.

**affected-node-verification**

> Run a change's own checks locally: select the affected nodes from the component map, plan each node's checks and related tests with generated outputs produced first, probe the machine's tools and report with actionable fixes, keep the command table in sync with the node docs, and share one machine tool config across worktrees. The result classification (PASS, FAIL and NOT RUN) is shared by the task gate, the branch gate and the verify gate's commands. This capability also defines the push check, whose pass on a clean checkout opens the push gate.

---

## Next step

Run `/openspec-verify-change`, then finalize in the same turn.
