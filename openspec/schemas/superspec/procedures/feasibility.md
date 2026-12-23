# Brainstorm feasibility

Follow in order:

1. **Discover.** Read the applicable project guidance (the [project guidance rule](../rules/project-guidance.md) says what to find), `openspec/decision-policy.md`, the existing specifications and comparable implementations. Identify the components and operations the change is expected to touch.
2. **Identify approaches.** List the credible ones, starting with the established project pattern. Consider an alternative only when a material trade-off exists; set no number of alternatives and invent none.
3. **Test material assumptions.** An assumption is material when a negative result would change the approach, scope, dependencies, acceptance criteria or essential ordering. Obtain evidence for it before proceeding, from the cheapest sufficient source: the repository, its documentation, then an experiment. A disproved assumption is settled here: the approach is rejected and appears in no later artifact as work to implement.
4. **Resolve choices** by the [owner boundary](../rules/owner-boundary.md).
5. **Record** the result in `brainstorm.md` by the [outcome rule](../rules/outcome.md), with the approach, the alternatives that were considered and the decisions.

An experiment is isolated, bounded and reversible, and adds no production dependency: use a scratch directory or branch, a time or size limit stated before it starts, and remove it afterwards.

When an owner answer introduces another material assumption, repeat steps 3 to 5 for it before recording `ready`.
