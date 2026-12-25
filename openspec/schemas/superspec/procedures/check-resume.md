# Check round resume

When the check round runs after a cleared stop or fails for good, follow this procedure. The check round inherits the review's child role by the [child role marker](../references/child-role.md).

After a cleared stop, run the check round on the reviewer the stop list records as in use: a recorded cell that cannot start is a failed round with the usual retry and fallback to the current session's model, and a recorded fallback means the current session's own model, whose failure stops and asks as a failed round does.

A finding the owner left open when clearing a stop does not count: tell the reviewer not to raise it again, and list it as already decided by the owner. A finding is left open by the owner when its stop-list entry is still `open`, or its reviewer fix is no longer there at the one check of the fix, unless the owner says they fixed it; then pass it as `fixed by the owner`, to be judged.

A check round that fails for good outside a cleared stop stops and asks like any failed round; a batched, catch-up or head review is then run again by its own resume rule, a breakdown review by its caller's stop record, while for a per-artifact planning review list the fixes after the cap as unchecked under "Decided without you" before you stop.
