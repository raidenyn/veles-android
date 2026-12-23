# Work decisions

`brainstorm.md` holds these lines under `## Work decisions`, each with a one-sentence reason, for a default as for an escalation:

```text
Design: inline | detailed — <reason>
Planning: tasks-only | detailed — <reason>
Execution: direct | delegated — <reason>
```

Decide each line by its rule below, not by choosing among profiles. The planning review decision stays in the Review mode entry. A missing or malformed line is pending: the step where it is due decides it, and the apply command decides any line still pending before dispatch.

1. Design is decided at the end of brainstorm and again at `tasks` once the specs exist: `detailed` when two competent implementers could satisfy the text and still make materially incompatible decisions, else `inline`. It is never lowered. `design.md` is always written; inline keeps the template headings, points to the decisions in `brainstorm.md` and names the applicable constraints.
2. Planning is decided at `tasks` after `tasks.md` is written: `tasks-only` only when the opt-in is present and correctness depends on no ordering constraint, intermediate state or hand-off the checklist cannot express; else `detailed`. It is never lowered. `plan.md` begins with `Planning: tasks-only` or `Planning: detailed`.
3. Execution is decided at the end of `plan` and recomputed by the apply command before every dispatch until the first receipt exists: `delegated` only when Planning is `detailed` and the split passes the [delegation test](../references/delegation-test.md); in every other case `direct`. A recorded `delegated` whose split no longer passes becomes `direct` with the reason. A change of execution alone never asks the owner. Write no detailed plan only to enable delegation.

**Opt-in.** Only tasks-only planning is behind it: a row of `openspec/decision-policy.md` whose Situation is `Planning depth of a change` and whose Action is `Tasks-only planning allowed`. Without the row or a readable policy, Planning is `detailed`. No other file carries it. Inline design and the Execution decision need no opt-in.

**A pending Planning line** reads the form of `plan.md`: its first line, or, when that is missing, micro-steps mean `detailed` and their absence a tasks-only plan. Accept a tasks-only form only when the opt-in row is present and readable at that moment and the Planning condition holds; otherwise record `detailed` and rewrite `plan.md` with `superpowers:writing-plans`. A recovered value never bypasses the opt-in.

**A recorded `tasks-only`** is checked against the opt-in row at every entry check, not only when decided; with the row gone or unreadable it is a raise to `detailed`.

**Raising a value** after its artifact exists (Design to `detailed` over an inline `design.md`, Planning to `detailed` over a tasks-only `plan.md`) is a revision of that artifact and of those that depend on it, and the revision procedure carries it out. A recorded `detailed` whose artifact is still in the lower form is an unfinished revision, completed before an executor starts.
