# Review outcomes

The review's outcome is one of these four values.

- `clean` when it ended on a round with no critical or high finding.
- `capped` when the cap was reached, you fixed every critical or high finding of the last round (none open, no reviewer fix) and the check round found no critical or high finding.
- `fixed after cap` when the reviewer made the fix after the cap (kept by the owner when its stop was cleared) and the check round found no critical or high finding.
- `owner cleared` when the owner cleared a stray-write or `fix failed` stop without keeping the reviewer's fix and the check round then found no critical or high finding, or cleared an `open after check` stop.

`capped` and `fixed after cap` require a check round without an open critical or high finding. Record the value where the caller says: the planning review's records or the head review's line. Apply reviews write no outcome line.
