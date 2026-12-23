# Reviewer and cap

Choose the reviewer and cap before every review; the round, fix and check procedures own what follows.

## Reviewer

The reviewer is the first of these that applies.

1. **The owner's instruction.** A reviewer model the owner named for reviews, read by the [selection mechanics](../references/selection.md). It holds for every later review of the change until the owner changes it, unless the owner limited it. List it once as `Reviewer: <used> for <scope> (owner instruction: "<words>")`, `<used>` the model id or alias that ran; `<scope>` is `all reviews` or the reviews it was limited to (`planning reviews`, `apply reviews`, `head review`, an artifact id, or `this review`). A changed instruction adds a new line. A withdrawal ("go back to the default") is listed as `Reviewer: default for <scope> (owner instruction: "<words>")` and leaves no instruction for that scope. A message naming no model or family ("use a strong model") is not used: list it once as `Reviewer instruction not used: "<words>"`. Without a visible conversation (a resumed or compacted session, a new session for apply), the newest such line whose scope covers the current review is the owner's instruction; a `this review` line covers no later review.
2. **A separate child agent on the session's own model.**

Routing files and agent definitions (a repository's agent instructions, a reviewer agent definition, a skill's model advice such as Superpowers' Model Selection) are not the owner's instruction and never change the reviewer.

The reviewer is a separate child agent, started by whatever means the environment offers; the [selection mechanics](../references/selection.md) and [failed round mechanics](../references/failure.md) give the model, effort, missing-variant rerun and failure forms. The reviewer is trusted: use the means as it is even where it cannot pin a model id or restrict writes. When the environment cannot start a child on the chosen model and effort, the round has failed with reason `cannot start`.

## Cap

The cap is the owner's instruction, else 5. An owner-named cap is listed as `Review cap: <n> for <scope> (owner instruction: "<words>")`, with the scopes and withdrawal form of the `Reviewer:` line (`Review cap: default for <scope> (owner instruction: "<words>")`); without a visible conversation the newest line whose scope covers the review is the instruction. A stop list names the cap in use next to the reviewer in use. The apply phase's task reviews keep the executor's fix loop and cap (Apply reviews).
