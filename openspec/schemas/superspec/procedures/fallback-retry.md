# Retry and fallback

When a round has failed, retry it once on the same reviewer. The retry and any fallback child prompt keep the failed child's marker by the [child role marker](../references/child-role.md): the review's role for a round, `writer` for the writable post-cap fixer. A call killed by a time limit is rerun once the same way; that rerun is the round's retry, and if it is killed too, the round has failed. A failed round gives no findings, even if its output holds some, and does not count as a round, toward the cap or as a round with no critical or high finding.

When the chosen reviewer, unless it is already on the session's own model, fails a round and that round's retry, run the rest of this review, rounds already completed still counting, on a separate child on the session's own model id, at the session's effort where exposed, else without an effort flag, started as a separate child agent whatever the chosen reviewer's model.

List under "Decided without you" `Reviewer for <step>: <reviewer> failed (<reason>); used <session model>`. `<step>` is the artifact id, `batched review`, `catch-up review`, `task <N>`, `task <N>-<M>`, `whole-branch review` or `head`, as the caller names it; `<reviewer>` is the reviewer as used. `<reason>` is the retry failure reason in the [failed round mechanics](../references/failure.md). The next review starts from the chosen reviewer again.

When a reviewer already on the session's own model (no owner instruction, the owner's model naming the session's model id, or the fallback) fails a round and that round's retry, stop and ask the owner.
