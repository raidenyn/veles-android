---
pointer: "After verify, the schema's `finalize` step carries the pull request to its merge; `master` also needs a branch that is not behind, answered and resolved threads, and `ci-ok` with `pr-title`; tracked work has more steps; read this file at finalize if it was not delivered."
skills:
  - "openspec-continue-change"
  - "openspec-archive-change"
commands:
  - "\\bopenspec\\s+instructions\\s+finalize\\b"
  - "\\bgh\\s+pr\\s+(create|ready|merge)\\b"
---
# What `master` adds to the ship flow

The schema's `finalize` step owns the way to the merge. This rule only adds what `master` needs:

- **Tracked work:** when the change has a `tracker.md`, read *Tracked work in the ship flow* of `docs/superspec-workflow.md` before the draft pull request. Untracked work writes to no board and no issue.
- **Required checks:** at the ready gate the documented set is the one in `docs/ci.md`: `ci-ok` and `pr-title`. The verify step runs before a pull request exists and uses the push gate and the device run instead. An empty or unreadable list of required checks is no pass, whatever the monitoring step says: ask.
- **Behind:** when `mergeStateStatus` is `BEHIND`, withdraw an armed auto-merge, run `gh pr update-branch`, pull, and go back to the ready gate. The schema's `procedures/moved-head.md` decides about the head review.
- **Threads:** answer every review thread with the fixing commit or the reason, then resolve it. Never resolve one without an answer; an open thread blocks the merge.
- **Reports:** report a merge blocker that you cannot resolve at once; never wait for it in silence. When the user says stop, report the state and what is unfinished.
