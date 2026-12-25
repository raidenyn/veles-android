## Design Summary

OTP-17 (issue #99, RFC section `### OTP-17` in `docs/rfcs/2026-08-21-otp-external-devices.md`) turns the Chrome
connector page from a transport console into the product page. The delivery of codes already works (OTP-14); the
page shows them as plain text lines, lists raw connections, and pairs only through a debug panel.

- **Recent codes** come first: one card per code with the phone, code, merchant, amount, age, time left and a
  Copy button. Cards appear at once when the page opens, from `chrome.storage.session`, before any phone connects.
- **Badge:** the toolbar icon shows how many codes are live. The service worker removes expired codes and updates
  the badge also when the page is hidden, frozen or closed.
- **Phones:** one row per remembered phone with its state, its last result, and Connect, Disconnect, Refresh codes
  and Remove. Remembered phones reconnect by themselves when the page opens. When the saved Bluetooth address no
  longer works, the page forgets it and searches, and the user picks the phone.
- **Pair a phone:** search, choose the phone, type the six digits, compare the fingerprint. Then it connects.
- **Native bridge problems:** what is wrong, a link to the installer, and Retry, which keeps codes and phones.

## Outcome

Outcome: ready
Authority: the accepted RFC task `### OTP-17`, which `openspec/decision-policy.md` trusts as owner approval for the
scope it settles; for pairing in production builds, the owner decision of 2026-12-24 in Key Decisions.
Assumptions:
- `chrome.storage.session` survives a reload and the closing of the page, an alarm of the service worker fires
  after the page is closed, a Web Lock taken by the page is visible to the worker, `navigator.clipboard.writeText`
  works in a click handler, and `setBadgeText` without a tab id is global — experiment of 2026-12-24 with a
  throwaway extension in headless Chrome 159: all held; an alarm set 31 s ahead fired 2 ms late.
- `chrome.storage.session` is memory only and closed to content scripts by default — Chrome's documentation of the
  storage area; the extension never calls `setAccessLevel` on it.
- Every code lives 600 s on the phone, so its age is 600 s minus what is left — `LIFETIME_MILLIS` in
  `android/app/src/main/java/me/nagaev/veles/delivery/OtpEventBuffer.kt`.
- Code text may hold letters and has 1 to 16 bytes, so the six-digit copy path of the worker cannot carry it —
  OTP2-REC-030 and `web-extension/src/background/clipboard.ts`.
- The recovery policy already runs an independent bounded cycle per phone — `ReconnectPolicy` in
  `web-extension/src/connector/reconnect.ts`.
- A connect without a peer id fails when two phones are remembered, so the page must say which phone is meant —
  `SessionManager.intendedPeer`.
- An enrollment link knows its peer id while it runs but answers `undefined` after it stopped —
  `PairingLink.boundPeerId` in `web-extension/src/pairing/link.ts`.
- `ChromeTrustRepository.peers()` writes the store on every call, so it must not be polled — `update()` in
  `web-extension/src/trust/repository.ts`.
- Two phones, Windows and the Mac are reachable — `adb devices` lists two phones and `homepc` reports the PC and
  the Mac awake on 2026-12-24.
Constraints:
- No code in local or sync storage, a log, a diagnostic entry or an error text; ten minutes and five events at
  most — RFC "OTP model and retention" and "Safe observability"; OTP2-REC-030a.
- A frozen, discarded or closed page clears the badge at once — RFC "Failure handling".
- A saved address never proves identity — RFC "Later use"; `web-extension/src/connector/hints.ts`.
- Fail-closed text never suggests that trust is erased automatically; a reset runs only on a confirmed user action —
  `openspec/specs/trust-store-failure-recovery/spec.md`.
- Selection of a phone is by installation id only — `openspec/specs/peer-revocation/spec.md`.
- The debug strings listed in `web-extension/test/bundle.test.ts` stay out of production, so the new text must avoid
  each of them (for example "Pairing code", "Start pairing", "Cancel pairing", "Reset identity").
- The service worker owns no native port, session or cryptography — RFC "Service worker".
- Injected clocks, no sleeping unit test — `.agents/rules/repo-no-time-based-tests.md`.
- New functions score at most 15 — `.agents/rules/repo-cognitive-complexity.md`.
- Real Chrome with a real phone before done — `.agents/hooked-rules/repo-real-device-testing.md`; compare signing
  certificates before `adb install -r` and never clear data — `android/AGENTS.md`.
- A new capability needs a wrapper page and a navigation entry — `docs/AGENTS.md`.
- No new dependency — `openspec/decision-policy.md`.

## Approach and alternatives

Chosen: the page stays the only owner of the history and mirrors it to session storage; the worker only removes
expired entries and counts them.

- **Worker owns the history** — rejected: codes would travel in runtime messages, and the RFC keeps history out of
  the worker.
- **Page timers only, no worker clean-up** — rejected: a closed or frozen page runs no timer, so codes would stay in
  session storage past ten minutes and the badge would be wrong.
- **Clear the storage whenever the page closes** — rejected: reopening the page is the normal use, and it should
  show codes that are still live.
- **Copy through the offscreen document** — rejected for manual copy: the page has focus, so it can write directly
  and no code leaves it. The offscreen path stays for automatic copy (OTP-18).
- **A UI framework or an accessibility test library** — rejected: a new dependency for one page.

## Key Decisions

- **Pairing in production builds (owner, 2026-12-24).** The owner chose "Allow pairing (Recommended)": the
  production extension may pair before Gate B is accepted. Gate B stays `OPEN` and must be accepted before the
  extension is published or used.
- The `alarms` permission is added. Chrome shows no warning for it. It is the only way to remove codes on time
  while the page is closed.
- The badge counts live codes and is global, so it is visible from every tab. The diagnostic `ON` badge goes away.
- Closing, reloading, freezing or discarding the page keeps stored codes until they expire. A native port that
  closes while the page lives clears them, as today. A bridge that never became ready clears nothing.
- Restored codes are shown only when their phone is still in the trust store.
- Age comes from the remaining lifetime, not from the phone's clock, which may be wrong.
- Remembered phones reconnect when the bridge is ready. When the phone cannot be reached at the saved address, the
  address is dropped: after three automatic attempts that all failed that way, or after one that the user started. A failed authentication
  changes no stored data (`openspec/specs/reconnect-authentication/spec.md`). Both end in a search.
- After pairing the page connects to the new phone without a further click.
- Remove is one confirmed action, as on Android: ask the phone too when it is connected, always delete here, and
  say when the phone may still list this computer.
- A reset is offered only when the paired phones cannot be read.
- The debug panel stays in development builds, unchanged.

## Work decisions

Design: detailed — storage ownership, the clean-up race between page and worker, and the connect flow could be decided incompatibly from the RFC text alone.
Planning: detailed — the tasks share interfaces and the tasks-only opt-in is absent.
Execution: direct — confirmed after the plan: Tasks 7 to 15 change `connector.ts` and its harness one after another, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles scope and behaviour, and the open choices are local to the extension.
- Reversible: fails — one requirement is renamed, because the owner lifted the ban on production pairing.
- No staged review required: holds — the one Ask is answered; no owner instruction for staged review.

## Decided without you

- Review mode: per-artifact (criteria: a requirement is renamed).
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
Reviewed: proposal, 2 rounds, clean
Reviewed: design, 2 rounds, clean
Reviewed: specs, 2 rounds, clean
Reviewed: tasks, 2 rounds, clean
Reviewed: plan, 2 rounds, clean
- The clearing rule of the RFC ("native-port closure clears OTP history") is narrowed to a port that closes while
  the page lives; the RFC gets an amendment that says so.
- New Chrome permission `alarms`, without a warning for the user.
- Opening the page reads the trust store, which creates this computer's local identity on first use.
- Phone removal and the reset of unreadable trust get product UI here: a phone cannot be paired again before it is
  removed, and until now only the debug panel could do that.
- The installer link goes to the GitHub releases page of this repository; no installer is published there yet.
- If the system clock is set back while the page is closed, a code can show for longer than it should, but never
  more than its lifetime after the page opens. Chrome offers no clock that would detect this.
- A connect that the user starts lifts a phone's hold-back when it starts, not only when it succeeds (design D4);
  after a failed one the next host restart retries that phone.
- Closing a search stops only a scan that is running; one that is still starting runs until its own limit.
- The development panels are wider than 320 px; the browser checks remove them. Production has none.
- A search opened while the previous scan still stops starts no new scan; `Search again` does.
- Apply review, low findings left open: the removal and reset notices go after 5 s; a row can say `Searching…`
  after its scan ended; a second device choice during a connect is dropped and the failure shows for it;
  `No phone is paired yet.` can show before the first read or with an unreadable store; `Could not authenticate`
  can stay after a reset without a bridge; the badge owner can be removed for a page that reports during a removal;
  cancelling a pairing announces `Choose the phone from the list.`; after a refused scan, `Search again` then
  `Close` leaves the scan running for up to 300 s; an automatic search can open for a phone that was just removed
  when its link drops before the removal answer is sent.
- Device run, fixed in scope: the first connect after a pairing, after a page start or a host restart waits 5 s (the OS still holds the old link); a late `timeout` answer of the host for a request that already timed out here is ignored once.
- Device run, fixed in scope: with the computer's Bluetooth off the Windows host fails a connect at an address stage, so a saved address is now dropped only after a phone search started.
- Device run, fixed in scope: a Connect pressed while the remembered connects wait after a host start leaves that
  cycle to run (a new macOS host's first connect can fail at once).
- Apply review rounds 3 to 5, low findings left open: no test for a removal or port loss during the wait after a
  pairing; a Connect during the wait changes nothing on screen; a held-back phone's Connect right after a host restart
  does not wait; such a Connect whose cycle exhausts during another phone's search only marks the row; a late `hello`
  error is ignored after its timeout; a late success after a local timeout still closes the port; a device chosen in a
  search and Disconnect then Connect get no release wait.
- Head review round 1 (claude-opus-5-6), 2 high and 4 low findings, all fixed: a phone removed and then partly paired
  again could not be removed; a cancelled pairing that ended late failed the next one; a Disconnect's hold-back
  outlived a later Connect; two texts named a Retry button the page does not show; the outdated-bridge text named no
  package; the diagnostics list was rebuilt at every render.
- Head review round 2 (claude-opus-5-6), no critical or high finding; its 2 low findings fixed: on macOS the error
  banner named a button that the page does not show; a connect still running for a removed phone could be joined by
  the next pairing of that phone.

## Open Questions

None.

## Questions to the owner

### 2026-12-24: Pairing in production builds of the extension

Question: OTP-17 adds the real pairing screen, but `otp-protected-pull` forbids pairing in a production build of the
extension while Gate B is not accepted, and the matrix is `OPEN`. Options: allow pairing and widen the waiver that
Android already has (recommended), or hide the screen from production bundles until Gate B is accepted.

Answer: "Allow pairing (Recommended)".

### 2026-12-24: Order of the device runs while another task holds the devices

Question: the run of #97 restored its setup and waits for an answer of its own that would make it pair a phone again.
Which goes first: this task's Windows run now, or #97's end?

Answer: "#99 Windows run now (Recommended)". #97's question stays unanswered until this thread says the phones are free.

### 2026-12-25: OTP-15's push waiver and pairing in production builds

Question: the RFC lets OTP-15 push real OTPs before Gate B "while the production extension has no pairing", and this
change lets production builds of the extension pair. Does the push waiver still hold? Options: yes, and the OTP-17
amendment replaces that condition too (recommended); or hide pairing from production builds.

Answer (2026-12-25): "Yes, it holds (Recommended)".

### 2026-12-25: VoiceOver pass on macOS

Parked: VoiceOver on the Mac needs a person to hear it; every other scenario of the macOS run passed on the real Mac
and phone, with the keyboard alone too. Options: merge with VoiceOver listed as not run (recommended); or the owner
runs the VoiceOver pass with a test setup made again for it.

Answer (2026-12-25): "Merge without it (Recommended)".
