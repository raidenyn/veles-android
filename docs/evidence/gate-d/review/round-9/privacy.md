# Gate D round 9 — privacy

Reviewed commit `2b61f22b700e741619562a841ca3438e9243f72e` against its parent `c5e49ed8659b699512616cd1d8d5ea72906320cd` (`c5e49ed8`), limited to that commit's changes.

## Round 8 findings

- **Fixed — Medium, the checks did not tie OTP history to session storage.** `web-extension/scripts/host-browser/toolbar.mjs:83–84,119–127,149–150` sends a code through the browser's connector and checks the real storage APIs for that receipt. Moving the shared history wiring to local storage would leave the session key empty and fail the assertion. `web-extension / browser-tests` invokes this script, and the evidence matrix now names the job. See below for the scope and timing of the new assertion.
- **Fixed — Low, the stored-field assertion covered only the event.** `web-extension/test/store-texts.test.ts:169–178` also checks the exact enumerable keys on the serialized snapshot and each sampled entry, covering additions at either wrapper level independently of the event fields and of parser changes.

## New findings

- **Low — The browser assertion can read before the history write finishes.** `web-extension/scripts/host-browser/toolbar.mjs:83–84,119–126,149–150` waits for rendered text and reads storage once. `web-extension/src/connector.ts:1093–1097` renders before scheduling the mirror, which writes under an asynchronous lock (`web-extension/src/delivery/history-mirror.ts:56–64,80–93`). If the worker still holds the lock when the code renders, Chromium can return no session entry before the correct write commits and fail CI. Wait for the known receipt in session storage under the existing bounded browser wait before checking local storage.
- **Low — The storage assertion runs on the development build only.** `web-extension/scripts/test-host-browser.mjs:35–43` dispatches `toolbar` with the default `dist` artifact and sends the production artifact only to `versions`. A future packaging change that accidentally selects a different history adapter for the production channel could move OTP history into local storage there while the development test and production bundle's name/permission checks still pass. Run the storage scenario on the production artifact too.

Verification: 30 offline Vitest tests passed across the source and release-bundle store-text suites; the latter used the existing build. Reviewed the Chromium scenario and CI wiring statically. No Chromium or hosted CI execution, browser-close lifecycle run, store listing, signed package, Android device, Bluetooth, or system clipboard was reviewed.

Verdict: 0 critical, 0 high, 0 medium, 2 low
