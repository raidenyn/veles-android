# Review records

The review lines and the stop record. A planning review writes the review lines in the `## Review mode` entry of `brainstorm.md` and copies them under "Decided without you"; its stop record goes under "Decided without you" there. An external review writes them where its caller names.

## Review lines

- `Re-check: holds`, `Re-check: holds (apply)` or `Re-check: switched (<criterion>)`, written by every Re-check. `<criterion>` is the criterion's name without its parenthesis, e.g. `switched (Reversible)`.
- `Batched review: <rounds> rounds, <outcome>`, written when the Batched review ends.
- `Catch-up review: pending`, written by a Re-check that switches or on the owner's later request, then `Catch-up review: <rounds> rounds, <outcome>` when the catch-up review ends.

`<outcome>` is an outcome value of the Review rule, `owner cleared` included, and `<rounds>` does not count the check round. A review that stops for the owner writes no result line; the clear procedure writes it when it clears the stop. When a line changes, replace its copy instead of adding one.

## Stop record

Write `Stopped: <reason> in <artifact>`, with the stop list as one block directly before it, so each entry belongs to the `Stopped:` entry that follows. `<reason>` is `stray write <files> by the fix of <finding>`, `fix failed (<reason>) by the fix of <finding>` or `open after check <findings>`. `<artifact>` is the artifact under review; for a Batched or catch-up review it is `batched review of <files>` or `catch-up review of <files>`, `<files>` being the planning files the finding names, else, for a stray write or `fix failed`, the files the fixer reported changing, else the planning files under review. Read `<artifact>` from the last ` in ` of the line.

The stop list holds one entry per critical or high finding of the last round with its state: `fixed by you: <files>` (with the commit, at the head), `fixed by the reviewer: <files>` or `open`, a rejected finding being `fixed by the reviewer: <files>` when the reviewer's fix fixed it and otherwise `open`, with your reason. It also holds the low findings you fixed after the cap as context; the reviewer in use, being the chosen reviewer, `<session model> (fallback from <reviewer>)` or the session's model, and the cap in use; and, for an `open after check` stop, the check round's critical and high findings. Every entry is marked as awaiting the owner. A stop has a stop list when its list names the reviewer in use. A replacement list, raised by an `open after check` stop after a cleared stop, holds only the check round's critical and high findings and the reviewer and cap in use.

## Head review lines

`Head review: <rounds> rounds, reviewer <model>, <outcome>, head <sha>` and `Head review stopped: <rounds> rounds, reviewer <model>, <reason>, head <stopped sha>`; `<rounds>` excludes the check round, `<outcome>` is a review outcome, and `<stopped sha>` is read from the last `, head ` of the line.
