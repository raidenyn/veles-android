---
pointer: "`git push` is denied until `node .agents/harness/verify-gate/cli.mjs run task-end` passed for HEAD; delivered at `openspec instructions finalize` and at a denied push; read this file then if it was not."
commands:
  - "\\bopenspec\\s+instructions\\s+finalize\\b"
gates:
  - "\\bgit\\b[^;&|\\n]*?\\spush\\b"
requires: ["verify-task-end-pass"]
exempt:
  - "\\bgit\\b[^<>$`;&|#\\n()]*?\\spush\\b[^<>$`;&|#\\n()]*?(?:\\s(?<!-o )(?<!--push-option )(?<!--receive-pack )(?:--delete|-d)(?:\\s|$))"
  - "\\bgit\\b[^<>$`;&|#\\n]*?\\spush\\b(?:\\s+-[^\\s<>$`;&|#]+)*\\s+[^\\s<>$`;&|#]+\\s+(?<!-o )(?<!--push-option )(?<!--receive-pack )(?:\\+?:[^\\s<>$`;&|#]+)(?:\\s+\\+?:[^\\s<>$`;&|#]+)*\\s*$"
---

Commit everything first, new files included: the check refuses a checkout with uncommitted or untracked
files.

Then run

```bash
node .agents/harness/verify-gate/cli.mjs run task-end
```

in the background and wait for it. The Android checks and related tests can take many minutes, and a
foreground run can exceed the shell tools' limits. While it runs, do not edit, commit, push or end the
turn: a changed file discards the result, and a turn end waits for the run.

Fix every `FAIL` and every unexpected `NOT RUN` (its fix text is the path), then push.

- A new commit, a new branch or a moved merge base needs a new run before the next push.
- `python3 -I scripts/verify.py`, with or without `--branch`, is for checking by hand. It does not open
  the gate.
- CI runs every test on the pull request.
