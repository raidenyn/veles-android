# Gate D round 10 — privacy

Reviewed commit `e57b488c480b5110253c557bc5f593a9c375ca81` against its parent `2b61f22b700e741619562a841ca3438e9243f72e`. Review was limited to this commit's changes; unchanged code was read to trace storage and CI wiring.

## Round 9 findings

- **Fixed by inspection — Low, the storage assertion could run before the history write.** `web-extension/scripts/host-browser/versions.mjs:34–43` polls session storage with the existing 30-second browser bound before checking local storage. A pending history write no longer causes an immediate failure after the UI renders. See the new finding about what satisfies the wait.
- **Fixed by inspection — Low, the assertion ran on the development build only.** `web-extension/scripts/test-host-browser.mjs:18–22,35–43` freshly builds the production channel and runs `versions` against it. That scenario now contains the storage assertion; `toolbar` no longer runs the assertion against `dist`. The store-text proof and evidence matrix both point to `versions.mjs`, which runs under the existing `browser-tests` job.

## New findings

- **Low — Unrelated session metadata can satisfy the receipt assertion.** `web-extension/scripts/host-browser/versions.mjs:34–39` searches the whole serialized result for an unquoted substring. If a storage regression redacts the OTP while the UI still displays `135790`, and the snapshot's `highestWall` is `1798693135790`, the wait succeeds and the local-storage check can pass even though the OTP was never stored. Wait for a session history entry whose `event.code` exactly equals the received value.

## Verification and limits

Syntax checks for both changed browser scripts and `git diff --check` passed. An offline Node check executed the actual HEAD predicate against a stubbed session-storage response and confirmed the false positive. Chromium, hosted CI, signed or store artifacts, browser-close retention, Android, Bluetooth, and the system clipboard were not exercised. No other commits or subsystems were reviewed.

Verdict: 0 critical, 0 high, 0 medium, 1 low
