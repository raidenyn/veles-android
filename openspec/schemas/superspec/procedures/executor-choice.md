# Executor choice

Before any dispatch:

1. **Decide pending lines.** Decide each `Design:`, `Planning:` or `Execution:` line still pending by the [work decisions rule](../rules/work-decisions.md). A pending Planning line reads the form of `plan.md`; a tasks-only form is accepted only when the opt-in row is present and readable now and the Planning condition holds, otherwise record `detailed` and rewrite `plan.md` as a [revision](revision.md).
2. **Artifacts.** Next, reconcile the recorded Design and Planning with their artifacts. A recorded `detailed` whose `design.md` is still inline, or whose `plan.md` is still a tasks-only plan, is an unfinished revision: complete it by the revision procedure before an executor starts.
3. **Recompute Execution** until the first receipt exists: `delegated` only when Planning is `detailed` and the split passes the [delegation test](../references/delegation-test.md), with its split table under the Execution line; in every other case `direct`. A `delegated` whose split no longer passes becomes `direct` with the reason; ask the owner nothing.

The executor follows from the recorded lines, never from which environment runs the session:

| Execution | Planning | Executor | Receipt value |
|---|---|---|---|
| direct | tasks-only | [direct executor](executor-direct.md) | `direct` |
| direct | detailed | [2b](executor-2b.md): `superpowers:executing-plans` | `executing-plans` |
| delegated | detailed | [2a](executor-2a.md): `superpowers:subagent-driven-development` | `subagent-driven-development` |

**Unavailable skill.** When `superpowers:subagent-driven-development` cannot run, Execution becomes `direct`. When `superpowers:executing-plans` cannot run, use the direct executor over `tasks.md`, reading `plan.md` for detail; the receipt records `direct`. When `superpowers:test-driven-development` cannot run, write the failing test first by hand. List each fallback under "Decided without you".

When the executor finishes, do not run **superpowers:finishing-a-development-branch**; write the receipt (step 3). Stop and report a missing linked file.
