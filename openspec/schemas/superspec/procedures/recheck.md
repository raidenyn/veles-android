# Re-check

At `tasks`, in `batch` mode with `Source: criteria`, check every criterion again against the written artifacts before going on. The guard runs it once more at the start of apply, recording `Re-check: holds (apply)` when all hold.

- All hold: write `Re-check: holds` in the Review mode entry and copy it under "Decided without you" by the [records reference](../references/records.md). The mode stays `batch` and the review stays deferred to `plan`: leave the mode, `Source` and criterion lines unchanged and run no catch-up review. Do not review `tasks.md` here: `plan` reviews it.
- One or more fail or are unsure: switch with one edit call that replaces the whole `## Review mode` section of `brainstorm.md`. It sets `Mode: per-artifact` (keeping `Source: criteria`), sets each such line to `fails` or `unsure` with its reason, and adds `Re-check: switched (<criterion>)`, naming the first of them in criterion order, and `Catch-up review: pending`. If one call is not possible, write `Catch-up review: pending` first and `Mode` after it.

After a switch, update "Decided without you": the listed mode becomes `per-artifact`, and add the copies of the `Re-check:` and `Catch-up review:` lines by the [records reference](../references/records.md). The `Re-check:` copy is the listing of the switch; add no second entry. Then run one catch-up review by the [catch-up procedure](catch-up.md); it covers the existing artifacts and records its result. Only this branch runs a catch-up review.
