# Review record: design — reviewer custom (Opus 5.6, medium)

Preset: custom (Opus 5.6, medium), named by the owner for this session.
Upstream inputs:
- brainstorm sha256 dd207052689a5690dc85f3b67eb5501fc4d3c2b98215d9470477f9579410f26c
- proposal sha256 c76d4f4196ee74f5db635de8b98c2389ef0e844e29cd068999dd0cdfcf06b70f

Cap: 5 rounds per reviewer per pass.

## Pass 1

### Round 1 — verdict: approve (0 critical, 0 high, 5 medium, 3 low)

| # | Severity | Finding | Disposition |
|---|---|---|---|
| M1 | medium | Step 2 would remove the edit lint and the limit lookup before the settings change. | Fixed: step 2 only adds the push mode. |
| M2 | medium | The list of places the deletion touches is incomplete. | Fixed: listed in D3. |
| M3 | medium | The push check's deadline can pass the level's limit. | Fixed: the limit less the turn-end limit less 60 seconds. |
| M4 | medium | The row about a broken engine hides cases in which a push passes. | Fixed: two rows, a paragraph and the risk. |
| M5 | medium | The real task-end run comes only at the end. | Fixed: it comes before the deletion, over the Android, Rust and extension nodes. |
| L1 | low | Whether the old engine imports the new module is open. | Fixed: it keeps its own copy. |
| L2 | low | A quoted program name is no longer gated; not listed. | Fixed: a row. |
| L3 | low | Only five rules have `opsx:` names. | Fixed. |

Eight minor fixes reopen the review.

### Round 2 — verdict: approve (0 critical, 0 high, 0 medium, 3 low)

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | low | "Always stops cleanly" ignores the wait for the gate's own lock. | Fixed. |
| 2 | low | Step 1 says "move" where D3 says "copy". | Fixed. |
| 3 | low | The quoted program name is missing from what the owner confirms. | Fixed. |

Earlier approval: design sha256 bb4579e23932ff0daf51a015bd8cf9e2d29e222c37d1631be0f4d5c62c9b3dd2 — re-pointed after the non-triggering fixes 1, 2 and 3 of round 2

## Pass 2 — five rows added to the table of differences in D4

The specs review found differences that the design did not name. The same reviewer judged the new rows in rounds 2 and 3
of the specs review.

### Round 1 — verdict: changes-required (0 critical, 0 high, 1 medium, 0 low)

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | medium | Three "Today" entries describe the hook mode that nothing runs any more. | Fixed: two rows deleted, the ignored-file row reduced to the real difference. |

### Round 2 — verdict: approve (no findings)

Approved content: design sha256 a94286678b164639dd26c3c149a73ee3fdae1f4d31718e802daf4ac6c54765d6
