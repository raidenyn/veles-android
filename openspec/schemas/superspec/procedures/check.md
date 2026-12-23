# Check round

Run it as the [review round](round.md) says, with the additions below. The caller supplies its inputs and question, and the stop record. It inherits the review's child role by the [child role marker](../references/child-role.md).

## End of the rounds

The rounds end after a round with no critical or high finding, or at the cap. A round with no critical or high finding ends the review with the outcome `clean`, and no check round runs, even when you fixed low findings of that round.

At the cap, every critical or high finding of the last round that you did not fix by the fix procedure is open, rejected ones included. If any is open, follow the [fix procedure](fix.md) once after the cap, then run the check round; this is the single post-cap fix invocation, no caller repeats it. With none open, run the check round.

## The check round

When the cap was reached on a round with a critical or high finding, run one more read-only round, the check round, after the fixes of that round and any fix after the cap, on the chosen reviewer or the fallback already in use.

Its inputs are the caller's inputs plus each critical or high finding of the last round with its state as the records reference writes it (fixed by you or by the reviewer, with the files; or open, with your reason when you rejected it), plus, as context only, the low findings of that round you fixed. After a cleared stop they also hold the owner's call: what of the reviewer's fix the owner kept and which findings the owner left open. Its question is the caller's question plus whether each fix resolves its finding without a new defect.

It is a full round: a new critical or high finding anywhere in the inputs counts for the stop, related to the fixes after the cap or not. It is not an ordinary finding round: the round procedure's finding handoff does not apply. The check round does not count in `<rounds>`; where the caller records the reviewer of the last completed round, it counts. Fix nothing after it.

With no critical or high finding, list its low findings and each finding fixed after the cap with its fix under "Decided without you" where the caller says, and, when the round ends without a stop, end with the [outcome](../rules/outcomes.md). With a critical or high finding, whatever the decision policy says, give the caller's stop record `open after check <findings>`, short names joined by `; `, with no comma; its low findings are listed with the stop list, not as awaiting the owner.

After a cleared stop, or when the check round fails for good, follow the [check resume](check-resume.md).
