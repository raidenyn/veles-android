# Brainstorm outcome

`brainstorm.md` holds one `## Outcome` section whose `Outcome:` line reads one of:

- `ready`: downstream artifacts may be written. It records the authority, evidence for every material assumption of the chosen approach, and the constraints now applicable.
- `awaiting-owner`: brainstorm resumes after the decision. It records the unresolved choice and its consequences.
- `research`: a bounded research task is started or linked. It records the hypothesis, the decisive experiment, the exit criterion and the return point.
- `blocked`: brainstorm is retried when the prerequisite changes. It records the missing prerequisite and the recovery action.

Write no planning artifact after `brainstorm.md` and no code unless the outcome is `ready`. Only the records that protect a recovery may be written otherwise, as the revision procedure says; an artifact with no review result is rewritten as the entry recovery says.

**Authority** is a cited precedent for routine reuse, or an owner decision linked to the agreed scope and recorded where `openspec/decision-policy.md` says approval records are trusted. Unless it names another place, the approval record is the decision's entry in Key Decisions, written in the session in which the owner answered, with the date and the owner's words quoted. A later session accepts such an entry and does not ask again.

Text written by the implementing agent cannot establish owner approval: an inference or paraphrase is no record, and a session adds or alters no owner entry without an owner message in that session or a record the policy trusts. Markdown cannot prove who wrote a line; a repository that needs proof names its trusted record in the decision policy.

**Recovery** when the outcome is incomplete or its basis fails:

- Evidence the agent can obtain (a precedent to cite, a probe to rerun, a rule to re-read, an incomplete record, a change started before this schema): complete the record yourself and continue. Ask nothing.
- A decision or prerequisite outside the agent's authority (`awaiting-owner`, `research`, `blocked`, or `ready` whose authority needs an unrecorded owner decision): stop and report the choice, the return condition or the prerequisite.

A changed decision, an invalidated assumption or a newly applicable rule invalidates only the downstream evidence it affects: return to brainstorm for that decision and preserve unrelated work.
