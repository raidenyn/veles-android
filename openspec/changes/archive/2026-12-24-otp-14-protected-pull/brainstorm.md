## Design Summary

OTP-14 (issue #96, RFC section `### OTP-14` in `docs/rfcs/2026-08-21-otp-external-devices.md`) connects the
phone's OTP buffer from OTP-13 to the protected session, and gives Chrome a short-lived merged history.

- **Phone:** a production handler answers each `pull_request` with one record: `pull_events` (0 to 5
  events), or `phone_policy_state` with `response_to_pull` when the delivery policy blocks it. The policy,
  phone state and expiry are read immediately before the answer. Acknowledgements are checked and change nothing.
- **Chrome:** a pull client sends one `pull_request` as soon as a `full` session opens, on first connect and on
  every reconnect, and again when the user asks. It decodes strictly, merges, then acknowledges.
- **Chrome history:** one in-memory store for all phones, at most five events, keyed by phone and event id. An
  event can only expire earlier than the phone said, never later.
- **Per-phone result:** each connection shows whether its last pull is running, returned codes, was empty, or
  was blocked by the phone's policy. A bad or missing answer ends only that session.
- **Debug builds:** the production handler becomes the default responder. An armed Gate B fixture still takes
  over. The synthetic probe keeps its adb push but no longer answers pulls.

The protocol is frozen and does not change.

## Outcome

Outcome: ready
Authority: the accepted RFC task `### OTP-14`, which `openspec/decision-policy.md` trusts as owner approval
for the scope it settles; for the open Gate B condition, the owner decision of 2026-12-24 in Key Decisions.
Assumptions:
- The buffer already gives a decision that fits the wire answer: `DesktopDeliveryCoordinator.recentEvents()`
  returns `Disabled`, `Blocked(policy, state)` or `Eligible(events)` with lifetimes 1..600 — read in
  `android/app/src/main/java/me/nagaev/veles/delivery/`.
- `DeliveryPolicy` ordinals are the wire policy values — stated in `DeliveryPolicy.kt`, OTP2-REC-031.
- Composite handlers on both sides call every child that handles a type, so two pull responders would answer
  twice — read in `HandlerComposition.kt` and `composeHandlers` in `web-extension/src/pairing/activation.ts`.
- A handler's `unprompted()` records are sent after the session is reported open and inside its serialized
  step — read in `SessionManager.apply` and `ClientSessionEngine`. A pull sent there needs no extra ordering.
- A handler error ends only its own session — `ClientSessionEngine` and `SessionManager.terminate`.
- `SharingService.sessionHost()` can reach Hilt objects: the debug build already calls
  `EntryPointAccessors.fromApplication` there.
- A release build cannot pair a computer: release `BuildSessionExtensions.attachPairing` does nothing, and the
  production extension bundle has no pairing panel (`web-extension/test/bundle.test.ts`).
- `performance.now()` may stop while a computer sleeps, so one clock is not enough to enforce expiry.
  This is treated as true without a measurement, because using both clocks is safe either way.
- Phones and the Windows PC are reachable: on 2026-12-24 the OnePlus 6T and NE2215 were attached. The Mac was
  asleep and cannot be woken remotely, so the macOS run may need the owner.
Constraints:
- Memory only, no telemetry, no OTP in logs or diagnostics, no plaintext path — RFC "Permanent privacy
  constraints", "Safe observability" and "Failure handling"; OTP2-REC-030a.
- The frozen contract: OTP2-REC-030 to 035 in `protocol/docs/veles-v1.md` and its fixtures.
- Transport packages stay separate from OTP code — `TransportBoundaryTest`, which allows a reviewed
  protected-delivery task to connect them.
- Injected clocks, no sleeping unit test — `.agents/rules/repo-no-time-based-tests.md`.
- Real phone, real Chrome and the end-to-end path before done — `.agents/hooked-rules/repo-real-device-testing.md`.
- Compare signing certificates before `adb install -r`; never clear data or regenerate keys —
  `android/AGENTS.md`, `.agents/rules/repo-signing-keys.md`.
- Debug hooks stay out of release artifacts — `releaseHookGuard`, `web-extension/test/bundle.test.ts`.
- A new capability needs a wrapper page and a navigation entry — `docs/AGENTS.md`.

## Approach and alternatives

Chosen: one production responder on the phone, and one production pull owner in the connector page.

- **Let `SharingService` import the coordinator** — rejected: it would open the transport to all OTP code. The
  transport declares a small factory interface instead, and the delivery package implements it.
- **Keep the synthetic probe as the debug responder** — rejected: debug builds could then never pull a real
  OTP, which is what this task must prove on devices.
- **Start the pull from `ConnectorApp` after `open()` resolves** — rejected: every connect path would need the
  call. The session handler's own opening record covers all of them.
- **Mirror the history to `chrome.storage.session` now** — not done: the OTP-14 scope does not name it, and
  the tab re-pulls after every reload. OTP-17, whose acceptance needs history before a connection, adds it.
- **Retry a failed pull in the same session** — rejected: a late answer could then settle the wrong pull.

## Key Decisions

- **Gate B (owner, 2026-12-24).** The RFC required accepted Gate B evidence before OTP-14 sends a real OTP;
  `docs/gate-b/matrix.json` still says `OPEN`. The owner chose "Waive for OTP-14, gate pairing
  (Recommended)". OTP-14 is built and wired in, and debug builds can pull real OTPs. Gate B stays open and
  must be accepted before a release build can pair a computer. OTP-15 needs its own decision. **Widened the same
  day** (see "Questions to the owner"): Android release builds may pair and send real OTPs before acceptance.
- A pull while sharing is disabled ends the session. Reporting an empty history would be a false answer.
- Chrome counts a lifetime from the moment it sent the request, not from when the answer arrived. Transfer
  time then shortens the display and never extends it.
- A repeated event keeps the earlier of its two expiries.
- Over five events, the ones that expire first are dropped.
- A blocked answer adds nothing and removes nothing: codes Chrome already received stay until they expire.
- A disconnect keeps received codes until expiry. Revoking or removing a phone clears that phone's codes. An
  identity reset, a trust-store failure and a closed native port clear all codes.

## Work decisions

Design: detailed — the pull ownership, the two-clock expiry and the late-answer rules could be decided incompatibly from the RFC text alone.
Planning: detailed — the phone and Chrome parts meet in a loopback, and the debug responder must switch in one step; the tasks-only opt-in is absent.
Execution: direct — later tasks use the interfaces of earlier ones, and one session can hold the whole change.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the frozen protocol settle the contract; the open choices are local.
- Reversible: holds — additive code, no stored data, no removed or renamed requirement, no migration.
- No staged review required: holds — the one Ask, Gate B, is answered; no owner instruction for staged review.
Re-check: holds
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 2 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Executor: direct, run by superpowers:executing-plans.
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The history lives only in the connector page's memory. The `chrome.storage.session` copy the RFC describes is
  left to OTP-17, whose acceptance criteria need it.
- Chrome waits 10 seconds for an answer to a pull, then ends that session.
- After a bad or missing answer Chrome shows an error and does not reconnect by itself, because an automatic
  pull would otherwise repeat the failure without end. The user can connect again.
- The connector page gets a plain list of recent codes and a "Refresh codes" button per phone. Layout, source
  phone, copy, badge and age belong to OTP-17.
- Unsolicited policy notices from the phone (at session start and before a push) stay with OTP-15. Chrome
  already accepts them.
- `velesDebug.pull()` and `pullAll()` now use the production pull. For events that are not synthetic they hide
  code, merchant and amount, so a real OTP does not reach the console or the debug readout.
- Apply, whole-branch review: 3 rounds. Round 1: 0 critical, 0 high, 6 low. Round 2 (test harness change): 0, 1
  high (fixed), 1 low. Round 3: clean.
- Apply: removed `validateAck`; the router checks only the acknowledgement's size and the pull handler checks the
  installation id (design D3).
- Apply: a repeated event with lifetime 0 removes the stored event, so a repeat never extends a lifetime.
- Apply: an unrequested or malformed answer is reported as a failure even with no pull outstanding, so the lost
  link starts no reconnect loop.
- Apply: the phone's session returns its unprompted records and the loopback test client sends them, as the real
  session host does.
- Apply: `npm run test:connector-browser` stops at the OTP-08 tab-discard step in Docker, identically on the base
  commit 40fdfa60; its connector-page checks before that step pass. It is not part of CI or the verify inventory.
- Apply: after the review, web-extension tests timed out on a loaded machine because the test helper did not
  wait for Web Crypto. Fixed in the helper; two 4096-request tests got a 30 s limit.
- Apply: the macOS run was done by an agent on the Mac over a T3 link, because SSH could not reach it.
- Apply, deferred low findings: expired codes can stay up to 30 s after wake on a visible page; the code list is
  rebuilt on every render, dropping a text selection; "Refresh codes" loses keyboard focus while disabled; the
  pull failure text says "Connect" next to a "Reconnect" button that restarts the bridge; the plaintext event
  body is not zeroed when the reply throws; one overlong comment line; the test harness does not say that a
  deliberate crypto hold must go through `patchSubtle`.
- Finalize: verify passed with one warning, the optional `test:connector-browser` script. The device runs were made on
  earlier commits with identical product code and were not repeated after the test-only commits.
- Head review, round 1: 1 high (release builds could pair and send real OTPs since #211; the owner widened the
  waiver, see "Questions to the owner"), 1 low (the verify record predated #211; corrected).
- Head review, round 2: 0 critical, 0 high, 2 low, both fixed (stale pull request text and task 1.3).

## Open Questions

None.

## Questions to the owner

### 2026-12-24: Gate B is still open

Question: the RFC requires accepted Gate B evidence before OTP-14 sends a real OTP; the matrix says `OPEN` and
all 38 rows are `NOT RUN`. The recommended option: OTP-14 is built and wired in fully, and debug builds can
pull real OTPs. Gate B stays `OPEN` and must be accepted before any release build can pair a computer. The RFC
gets a dated amendment, and OTP-15 needs its own decision.

Answer: "Waive for OTP-14, gate pairing (Recommended)".

### 2026-12-24: Chrome on macOS run (task 5.3)

Parked: the Mac does not answer (`homepc --host mac status`: asleep or away, checked several times on
2026-12-24); task 5.3 needs Chrome on macOS with a real phone. Options: wake the Mac and run it
(recommended), or drop the macOS run from this change and state that in the pull request.

Answer: "Should be available now. If not, ask Sirius via T3 to check waht happens." `homepc` still could
not reach the Mac after that answer, and Sirius was not a linked T3 environment; a link was requested.

Later answers, same day: the router, not the Mac, holds WireGuard; "Can you delegate all related task to
the machine agnet instead?" The run was done by an agent on the Mac through a T3 link, with the phone
steps done from the dev container. No longer parked.

### 2026-12-24: Release builds can send real OTPs (pull request #213)

Question: the head review found that OTP-16 (#211, merged while this change was built) lets a release build pair
from the Connections screen, so with this change a release build could send real OTPs while Gate B is `OPEN`.
The waiver covered debug builds only, and the guard test missed that path. Options: block delivery in release
builds (recommended), block pairing in release builds, or widen the waiver.

Answer: "Widen the waiver. We are not going to use or publish the app til the end of the proeject." Release
builds may pair and send real OTPs. Gate B stays `OPEN`. The guard test `GateBReleasePairingTest` was removed,
and the "Release builds stay unpaired" requirement now covers only the production extension. This replaces the
release condition in the entries above.
