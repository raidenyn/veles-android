# Gate D round 12 — privacy

Reviewed commit `8ffc96731d0ca7250a90513bbe5d6d5a2f91933b` against its parent `a9063aaaea4c75436630cf119060ca7945d7877b`. The only change is the session-history wait predicate in `web-extension/scripts/host-browser/versions.mjs`.

## Round 11 finding

**Fixed (low).** The wait now checks for an exact match at `entries[].event.code` under the session-history key. A flattened `entries[].code` no longer satisfies it. The subsequent local-storage assertion is unchanged.

## New findings

None.

## Verification and limits

The commit whitespace check and Node syntax check passed. An offline Node check ran the committed predicates against stubbed session storage: the parent accepted the flattened entry; HEAD rejected it, missing history, a timestamp-only match, a longer code, and a numeric code, and accepted an exact nested match.

Chromium, hosted CI, signed or store artifacts, browser-close retention, Android, Bluetooth, and the system clipboard were not exercised. Full history-schema validation and changes outside this commit were not reviewed.

Verdict: 0 critical, 0 high, 0 medium, 0 low
