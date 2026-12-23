# Retrospective

**Wins**
- The reviews of the planning files found what the diff could not show: the end of follow-up filing, a check of blocked
  issues that was about to disappear, and a rollback that would not have worked after the board's preparation.
- The policy rows were proved with the onboarding's own comparison script, not by eye.

**Misses**
- The first text of the always-on rule exempted conductor runs from the ban on identifiers. The whole-branch review found
  it; the planning reviews had read the same text and passed it.
- The first live run told the agent to write the run mark itself. Claude Code protects `.git/`, so the mark is now placed
  by the test's set-up.

**Plan deviations**
- The finalize receipt was written after the archive, not before it. The order of the ship flow is receipt first.

**Skill and workflow compliance**
- The first change that ran by schema version 6 from the brainstorm on. Per-artifact review took 9 rounds for five files.

**Surprises**
- The board adds sub-issues by itself, so a follow-up issue can land on it without any write of a session.
- `opencode run` against a server ends its output at the first turn end, while the held turn goes on in the server.

**Promote candidates**
- None for the rules.
