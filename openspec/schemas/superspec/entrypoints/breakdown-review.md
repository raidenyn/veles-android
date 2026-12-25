# Breakdown review

Run the independent review of a task list or milestone plan, with the review's rounds and findings classed critical, high or low. The caller reaches this operation in place of a whole Review rule, and nothing is published before its result.

The caller supplies:

- the inputs reviewed and every artifact they depend on, directly or indirectly;
- the question: can this work be implemented correctly from these files alone in a fresh session;
- `<step>`, by which the listings name the review;
- the files the writable fix may change, being the reviewed list or plan and the files a finding names;
- the stop record and what follows the owner's `, cleared`;
- where the listings go.

Run the rounds by the [round procedure](../procedures/round.md) with the `reviewer-docs` child role from the [child role marker](../references/child-role.md); it chooses the reviewer and cap by the reviewer rule, and the [reviewer-selection entry](reviewer-selection.md) covers that choice on its own. A round with no critical or high finding ends the review `clean` with no check round, even when low findings were fixed; at the cap, follow the [check procedure](../procedures/check.md). When the review stops, write the stop list and `Stopped:` line in the caller's stop record at the caller's listing location, marked as awaiting the owner. The caller owns that record, how the entry is resolved and how the review continues, and where any result line goes; do not use a change `brainstorm.md` stop check. Shared review behavior only: after the caller clears an entry that names a fix, check that fix once before its continuation, and an `open after check` entry starts no check round. When it ends without a stop, its outcome is the [outcomes rule](../rules/outcomes.md); when it records a line, the [records reference](../references/records.md) gives that line where the caller lists it.

This is not a change-folder planning review: it has no Review mode entry and no change `brainstorm.md` unless the caller names one, and its records go where the caller says.
