## Design Summary

OTP-18 (issue #100, RFC section `### OTP-18` in `docs/rfcs/2026-08-21-otp-external-devices.md`) lets the user turn on
automatic copying in the Chrome extension. It is off until the user turns it on, and it is one setting for all phones.

- **Setting:** a section "Automatic copy" on the connector page with an explanation, the state and one button.
- **What is copied:** the newest code of every answered pull, also when the same answer comes again, and every code
  that a phone pushes for the first time. This works while the connector tab is in the background.
- **Path:** the page asks the service worker, which opens the existing hidden clipboard page for one copy and closes
  it again. The worker reads the setting itself directly before the copy.
- **Feedback:** the section says whether the last automatic copy worked and from which phone. After a failure the
  title of the tab says so too, because the page may be in the background. No connection ends.

## Outcome

Outcome: ready
Authority: the accepted RFC task `### OTP-18`, which `openspec/decision-policy.md` trusts as owner approval for the
scope it settles, with the RFC sections "Copy behavior", "Clipboard helper" and "Chrome trust and session storage".
Assumptions:
- The hidden page copies any code of the protocol unchanged, not only six digits, while its tab is in the
  background, and the worker can refuse the copy after reading `chrome.storage.local` — experiment of 2026-12-25 with a
  throwaway extension in headless Chromium 145: `012345`, `00A1B2`, a code with spaces at both ends, Thai and emoji
  text arrived byte for byte in 11 to 16 ms; with the setting off nothing was copied.
- A test can make the copy fail by replacing `chrome.offscreen.createDocument` in the worker, and put it back — same
  experiment.
- The current path accepts six ASCII digits only — `web-extension/src/background/clipboard.ts`; a real code has 1 to
  16 bytes of UTF-8 (OTP2-REC-030).
- The copy path works after seven minutes in the background on Windows and macOS — `docs/otp-08-acceptance-2026-11-06.md`.
- The phone sends the events of a pull oldest first, but the protocol promises no order; the remaining lifetime is
  authoritative and the receipt time is informative only — `OtpEventBuffer.live()`, OTP2-REC-030.
- `chrome.storage.local` is closed to content scripts — `ChromeLocalStore.restrict()`, called at every worker start.
- Erasing the trust data removes only its own key, so a setting beside it survives — `ChromeLocalStore.clear()`.
- Two phones, Windows and the Mac are reachable — `adb devices` and `homepc status`, 2026-12-25.
Constraints:
- No code in local or sync storage, a log, a diagnostic entry or an error text — RFC "Safe observability",
  `openspec/specs/otp-protected-pull/spec.md`.
- An event with remaining lifetime 0 is never copied — OTP2-REC-030a.
- The hidden page gets only the immediate request; it owns no Bluetooth, trust, keys or history — RFC "Copy behavior".
- The worker owns no native port, session or history — RFC "Service worker".
- One status line announces changes, without a code; 320 px, 44 px targets, focus stays —
  `openspec/specs/chrome-connector-page/spec.md`.
- Injected clocks, no sleeping unit test — `.agents/rules/repo-no-time-based-tests.md`.
- New functions score at most 15; `bootstrapOwnedConnector` (17) must not rise — `.agents/rules/repo-cognitive-complexity.md`.
- Real Chrome with a real phone before done — `.agents/hooked-rules/repo-real-device-testing.md`.
- A new capability needs a wrapper page and a navigation entry — `docs/AGENTS.md`.
- No new dependency — `openspec/decision-policy.md`.

## Approach and alternatives

Chosen: the page decides what to copy, the worker decides whether it may, and the hidden page only copies.

- **`navigator.clipboard` in the page** — rejected: it needs focus, so it fails in a background tab.
- **The worker finds new codes in session storage and copies them** — rejected: the store does not say which pull or
  push a code came from, so a repeated pull could not copy again, and the RFC keeps history out of the worker.
- **Only the page checks the setting** — rejected: a request that already waits in the worker would still copy after
  the user turned the setting off.
- **The setting on the options page** — rejected: the results show on the connector page, and two pages would need
  to be kept in step. The options page stays the placeholder that it is.

## Key Decisions

- **Newest** means the longest remaining lifetime in that answer; on a tie the later one in the answer.
- **New push** means that the page does not hold the event yet and this session did not push it before. A repeated
  push, and a push of an event that a pull already brought, copy nothing.
- The first pull after each connect is a pull like any other, so a reconnect copies the newest code again. The RFC
  says "every successful pull"; the explanation on the page says so to the user.
- Turning the setting on copies nothing by itself. The next pull or push does.
- An unreadable or damaged setting counts as off.
- Turning it off takes effect in the page at once, before it is saved, and stops requests that still wait.
- The result of the last automatic copy stays until the next one, until the setting is turned off, or, after a
  failure, until the user copies a code by hand. A message that disappears after five seconds would be missed by a
  user who is in another tab.
- After a failure the tab title says "Not copied". The badge keeps showing the number of codes only.
- A copy that has no answer after 10 seconds counts as failed.
- A reset of unreadable pairing data keeps the setting: it is not trust data.
- The synthetic copy test in Diagnostics stays; it does not depend on the setting.

## Work decisions

Design: detailed — who checks the setting, what counts as new, and how long a result stays could be decided incompatibly from the RFC text alone.
Planning: detailed — the tasks share interfaces and the tasks-only opt-in is absent.
Execution: direct — confirmed after the plan: Tasks 3 to 5 build on each other and share `connector.ts`, so no write scopes are disjoint.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC settles the behaviour, and the open choices are small and local to the extension.
- Reversible: holds — no removed or renamed requirement and no migration; the new storage key can be ignored.
- No staged review required: holds — no Ask or Stop row applies to the planned work; no owner instruction for staged review.

Re-check: holds

Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (all criteria hold).
- Re-check: holds
- Batched review: 1 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The setting is on the connector page, not on the options page.
- What "newest" and "new push" mean, as in Key Decisions.
- After a failure the title of the connector tab changes, so that it is visible from another tab.
- After the clean first review round, its four low findings were fixed too and re-reviewed (round 2, clean): an old copy
  could show after off and on, one equal result was not announced, a failed-save notice stayed, and the second-tab
  case had no test.
- The device run after those fixes was on macOS with one phone, because another task held the Windows PC's Chrome.
- On macOS the screen was locked, so a background tab reported `visible`; hidden-page behaviour was proved on Windows.
- Head review: `master` (#236) was merged in, with one conflict in the view model tests, both test blocks kept. A
  request that waited in the worker through off and on now copies nothing, as the spec says; an outdated sentence in the
  OTP-08 page and the receipt's next step were corrected.
- After that merge and fix a short run passed on macOS 26.5.2, Chrome 159 and NE2215: off keeps the clipboard, a push
  with another tab active is copied, off then on copies, a second tab hides the section, off then Refresh keeps the
  clipboard, a refused clipboard is reported, and no code or merchant was in storage, diagnostics or consoles. The timed
  background run was not repeated.

## Open Questions

None.
