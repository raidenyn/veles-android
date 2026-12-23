# Project guidance

The constraints the project documents decide whether work may go on. No integration API, configuration file or lifecycle event is needed to find them: read the project's own guidance and rules.

| Boundary | Progress needs |
|---|---|
| Brainstorm | The constraints that apply to the intended behavior and to the components the change is likely to touch, including files that do not exist yet, whether or not the working tree has changes. Record each in the Outcome section with where it is written. Resolve a material conflict between a constraint and an approach before recommending the approach; investigate an unclear rule before committing to the affected decision. |
| Design and planning | `design.md`, `tasks.md` and `plan.md` respect the recorded constraints and include the guidance that would change an implementer's choices. Each task states an independently verifiable outcome. A task whose result would determine the design is a critical finding and returns the change to brainstorm. |
| Implementation | Use the available fast feedback; an expected failing test under TDD is compatible with work in progress. When the scope expands to a component the record does not cover, read the rules for it and update the record before any affected edit; evidence gathered for the earlier scope does not count for the new component. |
| Task completion | The task's stated outcome and the applicable project checks hold. A failed mandatory check keeps the task open, also after a restart. |
| Change completion | Every check the project documents as required has a current, trustworthy result for the checked tree. Silence, an unchecked assumption or an outdated result is not success. When required evidence is unavailable, preserve the work and record the missing prerequisite; an absent optional tool blocks nothing. |
| Finalization | Findings labelled advisory are handled by the implementer and reviewer and are not sent to the owner as warnings; a finding that shows a violated requirement blocks whatever its label. The owner hears again only for a consequential choice reserved for the owner. |

A decision the agent can settle itself, such as an invalidated assumption with a permitted alternative or a newly applicable rule, returns to brainstorm for that decision without involving the owner.
