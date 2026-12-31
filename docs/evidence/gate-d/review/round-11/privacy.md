# Gate D round 11 — privacy

Reviewed commit `a9063aaaea4c75436630cf119060ca7945d7877b` against its parent `e57b488c480b5110253c557bc5f593a9c375ca81`. The only change is the session-history wait predicate in `web-extension/scripts/host-browser/versions.mjs`.

## Round 10 finding

- **Partially fixed — Low.** The original `highestWall: 1798693135790` false positive is fixed, but `web-extension/scripts/host-browser/versions.mjs:34–39` still accepts an exact `code` property anywhere in the stored snapshot. If a serializer regression flattens `event.code` into `entries[0].code`, the wait succeeds and the local-storage check can still pass. The history reader rejects that entry because it requires `{ event, wallExpiry }` (`web-extension/src/delivery/history-store.ts:116–121`). Check for an entry whose `event.code` equals the received value.

## New findings

None beyond the remaining part of the round 10 finding.

## Verification and limits

`git show --format= --check HEAD` and the changed script's Node syntax check passed. An offline Node check ran the actual parent and HEAD predicates against stubbed session storage: HEAD rejected the timestamp-only and longer-code cases, accepted the matching `event.code`, and also accepted the flattened entry.

Chromium, hosted CI, signed or store artifacts, browser-close retention, Android, Bluetooth, and the system clipboard were not exercised. No other commits or subsystems were reviewed.

Verdict: 0 critical, 0 high, 0 medium, 1 low
