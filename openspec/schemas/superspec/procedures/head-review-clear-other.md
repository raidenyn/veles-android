# Other cleared head review stops

## Open after check

Run no check round. List the findings, the owner's changes since `<stopped sha>`, the owner's call and any uncommitted non-ignored file outside the files below (left uncommitted) under "Decided without you" in the archived `brainstorm.md`, with `owner cleared` in place of the awaiting marks. Commit the uncommitted changes to the files named by the check round's critical and high findings and by the stop list's `open` entries, and the files the owner names in their call, with the archived `brainstorm.md`, and no other file; commits the owner made since `<stopped sha>` stay as they are. Run the tests, push once by the Push rule and monitor until the ready gate holds; if PR head moved, follow [moved head](moved-head.md); replace the line with `Head review: <rounds> rounds, reviewer <model>, owner cleared, head <sha>` and list the same in the PR body, the outcome replacing the awaiting marks.

## Stray write or fix failed without a stop list

Clear it as before the check round, with no check round: check the fix once, list and commit as in the first cleared case, run the tests, push once by the Push rule, monitor until the ready gate holds; if PR head moved, follow [moved head](moved-head.md); replace the line with `Head review: <rounds> rounds, reviewer <model>, fixed after cap, head <sha>`, or `owner cleared` when neither the worktree nor those commits hold the fix. List `Cleared stop without a stop list: no check round` under "Decided without you" in the archived `brainstorm.md` (committed with the fix) and in the PR body, the outcome replacing the awaiting marks.
