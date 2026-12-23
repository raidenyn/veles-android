# Failed rounds

The failed-round definition belongs to `procedures/fallback.md`; this reference gives the failure reasons and how to wait.

## Reasons

The reason in a failed-round listing is one of:

- `error: <line>` — the call failed; `<line>` is the first line of the error or of the output starting with `Error`, colour codes removed, else the first non-empty line;
- `timeout` — a time limit killed the call and its retry;
- `no verdict` — the call returned without a filled-in `Verdict:` line last;
- `cannot start` — the environment cannot start a child on the chosen model and effort.

## Waiting

Run the reviewer in the foreground where the environment can, and wait for the child's final message.
