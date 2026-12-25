# Child role marker

Every child prompt Superspec starts for a review or the writable post-cap fixer carries one role marker as its first non-whitespace line, with no text before it. Only that line counts; quoted material later is ignored. Implementers and other child prompts stay unmarked. The markers are:

- `<!-- superspec:child-role=reviewer-docs -->` — planning, batched, catch-up and breakdown reviews.
- `<!-- superspec:child-role=reviewer-implementation -->` — apply task and whole-branch reviews, and head reviews.
- `<!-- superspec:child-role=writer -->` — the writable post-cap fixer.

A check round inherits the role of the review it checks. A failed child keeps its marker on retry and fallback: the review's role for a round, `writer` for the writable post-cap fixer.
