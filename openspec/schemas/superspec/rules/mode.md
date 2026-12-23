# Review mode

At brainstorm's end, once the approach is agreed, decide the review mode without asking the owner; follow the [mode criteria and override](../references/mode-criteria.md) for criteria and owner sources.

**Validity.** The entry is valid when `Mode` is `batch` or `per-artifact`, `Source` is `criteria`, `owner (input)` or `owner (brainstorm)`, and, for `Source: criteria` with `Mode: batch`, all three criterion lines read `holds`. Any other value, a missing or incomplete entry, or an entry with a `Re-check: switched`, `Catch-up review:` or `Revision: pending` line is invalid: the mode is `per-artifact`. Owner sources may omit criterion lines.

An owner who asks for `per-artifact` review after brainstorm gets it only while the mode is `batch`: set `Mode: per-artifact` (keep `Source`), making that change and the pending line atomic where one edit allows. When `proposal.md` already exists, write `Catch-up review: pending` in the Review mode entry before updating "Decided without you", so an interruption keeps it for the guard; otherwise write no pending line. Update that listing either way, copying the pending line only with `proposal.md`; a request while already `per-artifact` changes nothing. If `proposal.md` exists, then run one catch-up review at once by the catch-up procedure over the planning artifacts written so far; later artifacts are reviewed at their steps. Planning and the Review guard dispatch a pending line.

List the mode and any override under "Decided without you".
