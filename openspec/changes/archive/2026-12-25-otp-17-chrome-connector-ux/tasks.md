Every task that adds a test file also adds it to the `test` script of `web-extension/package.json`, which lists its files one by one, and ends with `npm test`, `npm run typecheck` and `npm run lint` passing.

## 1. Stored codes and badge

- [x] 1.1 Add the stored history format with strict parsing and sweeping (design D1); unit tests prove the round trip with `bigint` fields, every rejected malformation, expiry, the limit and the clock set back (evidence: history-store tests at 0bb632d)
- [x] 1.2 Let `OtpHistory` give a snapshot, live entries with their remaining time, and restore stored entries; tests with injected clocks prove that a restore never extends a lifetime, never undoes a clear or a removal, and only takes known phones (evidence: history restore tests at 6632f4c)
- [x] 1.3 Add the mirror between history and session storage; tests prove no write before the load ended, one write after it, joined writes, a clear that reaches the store, a stolen lock, a failed write, and that ending the page leaves the store alone (evidence: history-mirror tests at 27b8b19)
- [x] 1.4 Add the badge and the clean-up to the service worker with the `alarms` permission, and remove the `ON` badge and its message; worker tests prove count, alarm times, clearing at once for frozen, discarded, removed and replaced tabs, a late change of an ended page, another tab's end, and the stolen lock; the manifest and smoke tests hold the new permission list (evidence: badge, worker and bundle tests at 987a1c6)

## 2. Connecting to phones

- [x] 2.1 Sort connect failures by scope and extend the reconnect policy with a first delay, the `unproven` result and the exhausted callback (design D4); table tests and policy tests prove each row and the bound of three (evidence: failure-scope and reconnect policy tests at 3c101fd)
- [x] 2.2 Add the phone directory, one connect in flight per phone with the wait for an occupied link, and the hint source for the active family; tests prove joined reads, joined connects, five waits and no poll (evidence: phone directory, phone connects, hint source and trust tests at b94815e)
- [x] 2.3 Connect remembered phones when the host becomes ready, make the `host` cycle only reopen the host, keep failures per phone and hold phones back; app tests prove the behaviour of "Remembered phones reconnect without a user action", and that a host that dies during connects is restarted three times only (evidence: remembered-phones tests and full suite at a1f7647)
- [x] 2.4 Handle exhausted cycles, Connect by the user and the search target; app tests prove the behaviour of "Search replaces an address that no longer works" and which failures drop the saved address, and that Connect on an unfinished phone searches and finishes the setup without a code or ends with the remove-and-pair-again result (evidence: phone-search tests and full suite at 143ecc6)
- [x] 2.5 Load and save codes in the app, clear them only when a port that was ready closes, copy one live code, and render every 10 s while codes are live; app tests prove restore with a missing host, clearing on revoke, removal, reset, store failure and host end, and what the clipboard gets and which result is kept for each copy scenario (evidence: codes tests, full suite and bundle test at 5687353)
- [x] 2.6 Add the pairing flow and the peer id of a completed pairing; tests prove the steps, six digits only, success with fingerprint and first connect over an occupied link, failure, cancel at each step, and that the code is in no view model, diagnostic or error (evidence: pairing-flow.test.ts, pairing-app.test.ts at 6c195d6)
- [x] 2.7 Add removal of a phone and the reset of unreadable trust as app actions; tests prove removal with and without a session, removal during automatic attempts, and a reset only while trust is unreadable (evidence: remove-phone.test.ts at 7be504a)

## 3. Page

- [x] 3.1 Build phone rows, code cards, search and pairing panel, bridge guidance and error texts in the view model; table tests prove each state, action, age and error case with its wording, and that no text holds a code (cards aside), an id or a handle (evidence: phones.test.ts, code-cards.test.ts, page-text.test.ts, view-model.test.ts at 3c26478)
- [x] 3.2 Move the page view to its own module and rebuild the page structure and styles: one column at 320 px, targets of 44 px, visible focus, forced colours; component tests prove keyed updates and text-only rendering, and a unit test computes the contrast of both colour schemes (evidence: page-view.test.ts, keyed-list.test.ts, page-style.test.ts, npm run build at abc6a1c)
- [x] 3.3 Add the interaction: focus rules, one status line for announcements, the removal and reset dialogs, the pairing input; component tests prove focus and selection after updates, one announcement without the code, that a declined dialog changes nothing, and that the input is empty after submit, cancel and end (evidence: announcer.test.ts, page-interaction.test.ts at f9bce46)
- [x] 3.4 Wire the page into the production bootstrap; the full unit suite and the bundle guard pass, the development panel stays out of the production bundle, and the production bundle offers "Pair a phone" (evidence: bundle.test.ts, pairing-app.test.ts, test:bundle, package at 8a1cd03)

## 4. Packaged extension in Chromium

- [x] 4.1 Add `scripts/test-history-browser.mjs` to `npm run test:browser`; it proves codes without a host, badge count, copy into the real clipboard, clean-up by the alarm after the page closed, no code in local or sync storage, no access to session storage from a content script, 320 px layout, target size, forced colours and keyboard use (evidence: test-history-browser.mjs in Chromium, both mutations fail it at 7ff2639)
- [x] 4.2 Bring `scripts/test-connector-browser.mjs` to the new page; it passes at least as far as on the base commit (evidence: test-connector-browser.mjs reaches the same point as base 12debbf (Chromium closes in waitForRevocation after tab discard) at 92e7cdd)

## 5. Documentation

- [x] 5.1 Amend the RFC (pairing in production builds, codes that outlast the page, only a port that was ready clears codes when it closes, global badge) and update `docs/otp-07-connector.md`, `docs/otp-08-background-clipboard.md` and the Gate B runbook; the docs checks pass (evidence: docs checks, site check, Gate B journey tests 10/10 at 20d0131)

Not a task here: the page `docs/dev/specs/chrome-connector-page.mdx` and its entry in `docs.json` are added right after the archive step, on the same branch, because the site check rejects a page whose main spec does not exist yet. `plan.md` has the content.

## 6. Verification

- [x] 6.1 Run all checks of the `web-extension` and `docs` nodes and the verify gate; all pass (evidence: format, lint, typecheck, npm test, build, test:bundle, package, test:browser, docs checks, verify-gate turn-end at 4a4e9c9)
- [x] 6.2 Run the device scenarios of `plan.md` in Chrome on Windows with two real phones, including the storage scan and the missing-bridge repair; record the results for the pull request (evidence: Windows device run with two phones, 2026-12-25, at 9e35d85)
- [x] 6.3 Run the short device scenario in Chrome on macOS with a real phone, including a keyboard and VoiceOver pass; record the results for the pull request (evidence: macOS device runs with a real phone at 714fd35; VoiceOver pass not run, waived by the owner, brainstorm.md 2026-12-25)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
