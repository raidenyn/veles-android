# Clearing a stop

The clear procedure owns every cleared `Stopped:` entry. Only a listed stray-write or `fix failed` entry gets the interruption exception; `open after check` and a legacy stop without a stop list take the paths below.

## A listed stray-write or `fix failed` entry

First check the interruption exception: a stop list already carrying `check round: clean` in place of its "awaiting the owner" marks, or its batched or catch-up result line already written, means a clean check round ran before an interruption. Run neither check again: replace the entry with its record as the clean path below does, without listing again.

After the one check of the fix against its `<artifact>`, run that review's [check round](check.md) from the stop list, on the reviewer the stop list records as in use, with the [planning inputs](../references/planning-inputs.md) of the stopped step, or of that batched or catch-up review, the list's findings and fixes, and the owner's call: what of the reviewer's fix the owner kept and which findings the owner left open.

With no critical or high finding, in one edit list the check's findings and fixes, put `check round: clean` in place of the stop list's "awaiting the owner" marks and write the result line by the [cleared result line](clear-result.md) when there is one; then replace the entry with the finding, the fix (none if the owner reverted it), the stray files and the owner's call.

With a critical or high finding, in one edit call replace the entry with its record (the finding, the fix, the stray files and the owner's call), put the stop list entries' owner's call in place of their "awaiting the owner" mark, and add the new stop's list (the check round's critical and high findings, the reviewer and cap in use, awaiting the owner) followed by `Stopped: open after check <findings> in <artifact>`; `<artifact>` is the planning files the check round's findings name, else those under review. If one call is not possible, add the new list and entry first. Write no result line, report the new entry to the owner and stop. If the check round fails for good, leave the entry as it is; the check round runs again on resume.

## Other cleared entries

- `open after check`: run no check round. Write the result line by the cleared result line when there is one, `owner cleared`; then in one edit replace the entry with the findings, any change the owner made and the owner's call, and replace the stop list's marks.
- `stray write` or `fix failed` with no stop list: check the fix it names once against its `<artifact>`, with no check round. Write the result line as before by the cleared result line when there is one, list `Cleared stop without a stop list: no check round` under "Decided without you", then replace the entry with the finding, the fix (none if the owner reverted it), the stray files and the owner's call.
