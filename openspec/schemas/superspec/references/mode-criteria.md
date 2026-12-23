# Review mode criteria and override

The mode is `batch` only when every criterion below holds. A criterion that fails, or that you cannot settle, makes it `per-artifact`.

1. **Downstream cost**: no intermediate decision whose mistake would invalidate substantial downstream work.
2. **Reversible**: nothing difficult to reverse: no REMOVED or RENAMED requirement, no data, config or install migration, and no irreversible action.
3. **No staged review required**: nothing a row of `openspec/decision-policy.md` marks Ask or Stop for the change's planned work, and no owner instruction for staged review. Rows about pull request comments and the catch-all row ("No row fits") do not count. Without a readable policy, only an owner instruction counts.

The number of capabilities and the number of tasks are not criteria.

**Owner override.** When the change's input, or the owner unprompted during brainstorm, names `batch` or `per-artifact` for review, that mode wins over the criteria in either direction. Record it as `Source: owner (input)` or `Source: owner (brainstorm)`. The Re-check does not change it. Never set an override yourself.
