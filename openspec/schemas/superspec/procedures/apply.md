# Apply reviews

The apply procedure covers every review the apply phase's executor runs: under `superpowers:subagent-driven-development` (2a) each task review, each scoped re-review of the task fix loop, the whole-branch review and every whole-branch re-review; under `superpowers:executing-plans` (2b) and under the direct executor the whole-branch review and its re-reviews. 2b and the direct executor have no task reviews.

## Reviewer

Choose the reviewer and cap by the [reviewer rule](../rules/reviewer.md). Every apply review uses the `reviewer-implementation` child role from the [child role marker](../references/child-role.md). Start the reviewer as a separate child agent, with the apply worktree as working directory. The reviewer is trusted; name the apply worktree's absolute path in its prompt, because the environment may offer no working-directory setting. A chosen model the environment cannot start makes the round fail with `cannot start`, and the retry and fallback follow. The executor's Model Selection, a routing file or a reviewer agent definition does not choose the reviewer; implementers keep the executor's Model Selection. Under 2b and the direct executor this child replaces `executing-plans`' self-review: write no `Final review: self-review (no subagent tool)` line.

## Rounds and fixes

When a round starts, build the prompt by the [review prompt procedure](review-prompt.md). When a round fails, follow the [failed apply reviews procedure](review-failures.md). The whole-branch review and its re-reviews follow the [whole-branch loop procedure](review-branch.md).

Task reviews and their scoped re-reviews keep the executor's fix loop, its cap and its breaker; the cap, the finding-rejection rule and outcome values of the Review rule do not apply to them. Only the whole-branch loop counts against the Review rule's cap.

Not used in apply: the Review rule's post-cap fix, check round, owner stop and [outcomes rule](../rules/outcomes.md) values (the writable reviewer fix after the cap with its stray-write check, the check round, the stop for the owner with its stop list and record). Fixes are made by implementers, a fix subagent or the session under 2b; apply writes no `Reviewer fix` and no outcome line. Code fixed for a verify FAIL is not re-reviewed here: verify runs again and the head review covers it.

## Listing

Listing: under "Decided without you" in this change's `brainstorm.md` in the apply worktree; finalize copies it into the pull request. An owner's reviewer instruction first given at finalize is listed with the head review's listings. Records follow the [records reference](../references/records.md). Stop and report a missing required file.
