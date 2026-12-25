---
pointer: "In a conductor run, hand off the phase before you stop; see task-run."
stops: ["conductor-phase-open"]
---

This worktree is a conductor run. Before you end the turn, finish the phase by the schema, or record the hand-off in the run mark as `task-run` says.

On Claude Code, start host subagents in the foreground (`Agent` with `run_in_background: false`), so the turn waits on the call and T3 shows the work. Ending the turn is the correct way to wait for work whose end the host reports to this thread and that does not block the turn: a subagent still running after its call (an OpenCode subagent, or a Claude Code subagent continued with `SendMessage` or started in the background before this rule) or a background command on Claude Code. The stop hook does not hold a turn while host subagents run; for other waits this stop comes once per phase, so say what you wait for and end the turn again. Do not poll in a loop with `sleep`, `git log` or `gh pr checks`; the schema's own waits are not polling.
