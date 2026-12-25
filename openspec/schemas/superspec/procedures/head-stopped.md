# Head review stopped at entry

On every entry, before any step, check the feature branch's open PR body for a `Head review stopped` line.

Without `, cleared`, report it again and stop; start no review round and leave every uncommitted change, the fixer's or the owner's, untouched. The PR stays a draft.

With `, cleared`, first confirm the session checkout is on the feature branch (the receipt's `Branch`); if not, that is a failed step and you must not switch. Then go straight to step 9's head review guard; no other earlier step is run or rechecked, and the guard itself commits, pushes and monitors.
