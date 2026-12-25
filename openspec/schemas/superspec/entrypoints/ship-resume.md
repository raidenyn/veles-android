# Ship resume

Locate the change and resume the ship flow at its first unfinished step; the caller gives no step number.

First follow the [entry check](../procedures/entry-check.md). Then follow the [resume procedure](../procedures/resume.md). It owns the locate table, the receipt and archive state, the first unfinished step, the escape hatch and the monitoring, push, ready-gate, review and auto-merge rules after the archive. This entry adds no rule of its own.

After the last task is ticked the `change.apply.completed` lifecycle action or the plain-text fallback in `tasks.md` carries the completion handoff; this entry is never its only home.
