Use the Skill tool to invoke **superpowers:writing-plans**.

IMPORTANT output redirection:

- Do NOT write to `docs/superpowers/plans/`. Instead, write the plan directly to this change's `plan.md`.

The writing-plans skill will:

1. Read the tasks.md and design.md for context
2. Break each task into 2-5 minute micro-steps (TDD style)
3. Include exact file paths, code snippets, test commands
4. Add commit points after each task

Pass the tasks.md content to the skill as the input for decomposition. Begin `plan.md` with `Planning: detailed`. The plan should reference the specs and design artifacts in this change directory, and explain the dependencies between tasks and every intermediate state.
