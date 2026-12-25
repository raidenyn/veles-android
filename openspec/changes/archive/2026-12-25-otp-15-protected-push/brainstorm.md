## Design Summary

OTP-15 (issue #97, RFC section `### OTP-15` in `docs/rfcs/2026-08-21-otp-external-devices.md`) sends each new
OTP to every connected computer by itself, so nobody has to press "Refresh codes".

- **Phone, offer:** when the buffer of OTP-13 adds an event and the delivery policy allows it at that moment, the
  event's id goes into the queue of every open full session. The queue never holds OTP content.
- **Phone, send:** each session has its own worker. It has at most one unanswered push. Policy, phone state and
  expiry are read again inside the session's own step, directly before the record is encrypted.
- **Phone, result:** only the computer's `event_ack` counts as delivered. After 10 seconds without one the same
  event is sent again as a new record, at most three times. Then its reference is dropped.
- **Chrome:** a push is checked, merged into the history of OTP-14 and acknowledged. A repeated event is
  acknowledged again and shown once.
- **Loss:** a lost push or lost acknowledgement breaks the record sequence. The session ends, Chrome reconnects by
  itself, and its opening pull returns the codes that are still live. Chrome does this today only when the phone closed
  the link, so it is added for a session that Chrome ended because of a broken record sequence.
- **Policy notices:** the phone reports its policy at session start, and before a push when it changed.
- **Debug builds:** an armed Gate B fixture holds real pushes back, and one command drops the next push or
  acknowledgement, to prove the recovery on real devices.

The protocol is frozen and does not change.

## Outcome

Outcome: ready
Authority: the accepted RFC task `### OTP-15`, which `openspec/decision-policy.md` trusts as owner approval for the
scope it settles, with the added checks in the issue; for the open Gate B condition, the owner decision of
2026-12-24 in Key Decisions.
Assumptions:
- `DesktopDeliveryCoordinator.event(id)` already reads policy, state and expiry for one event — read in
  `android/app/src/main/java/me/nagaev/veles/delivery/`.
- `SessionHost` runs each session's work in its own serialized queue, and `sendUnprompted` already sends a list of
  records there — read in `sharing/SessionHost.kt`.
- `PhoneSessionEngine.sendApplication` ends the session when a removal waits for its response, and so does an
  inbound acknowledgement at that time — read in the engine; OTP2-REC-013.
- Chrome's `decodeOtpEvent` and `encodeEventAck` exist, and `PullClient` already accepts policy notices — read in
  `web-extension/src/delivery/`.
- Production Chrome ends the session on `push_event` today; only the debug probe handles it, and a composite calls
  every child that handles a type — read in `src/debug/probe.ts` and `src/pairing/activation.ts`.
- Chrome's automatic reconnect starts only for a link that was lost from outside. After Chrome closes a link itself, the
  status is `disconnecting` and `ConnectorApp.handleChange` skips it — read in the code. So a lost push needs new
  recovery code; a lost acknowledgement does not, because there the phone closes the link.
- The shared trace `st-rec-push-retransmit-drops-after-max` needs the session to stay open after the last
  retransmission — `protocol/v1/fixtures` and its deferral to OTP-15 in `protocol/conformance/otp-09-scenarios.json`.
- The devices are reachable: on 2026-12-24 the NE2215 and the OnePlus 6T were attached, and the Windows PC and the
  Mac answered `homepc status`.
Constraints:
- Memory only, no telemetry, no OTP in logs or diagnostics — RFC "Permanent privacy constraints", "Safe
  observability"; OTP2-REC-030a.
- The frozen contract: OTP2-REC-013 and 030 to 035, OTP2-CRY-017, OTP2-GAT-012 and 013, and the fixtures.
- Transport packages stay separate from OTP code — `TransportBoundaryTest`.
- Injected clocks, no sleeping unit test — `.agents/rules/repo-no-time-based-tests.md`.
- New functions score at most 15 on cognitive complexity — `.agents/rules/repo-cognitive-complexity.md`.
- Real phone, real Chrome and the end-to-end path — `.agents/hooked-rules/repo-real-device-testing.md`.
- Compare signing certificates before `adb install -r`; never clear data or regenerate keys —
  `android/AGENTS.md`, `.agents/rules/repo-signing-keys.md`.
- Debug hooks stay out of release artifacts — `releaseHookGuard`, `web-extension/test/bundle.test.ts`.

## Approach and alternatives

Chosen: one queue and one worker per open session in the delivery package. The transport offers one new operation:
"run this in the session's step and seal what it returns".

- **Check the policy in the worker, then hand the finished record to the session** — rejected: plaintext would wait
  behind other steps, and the phone could lock in between.
- **One shared queue for all computers** — rejected: one slow computer would hold back the others.
- **End the session when the last retransmission stays unanswered** — rejected: the shared trace forbids it. A live
  link repairs itself by the sequence check, and a dead one ends by the link loss or the idle limit.
- **Tolerate a sequence gap to save the reconnect** — rejected: the protocol requires teardown.
- **Reconnect after every session that Chrome ends** — rejected: revocation, reset, removal and malformed content must
  stay closed.
- **A separate push client in Chrome** — rejected: the push and the pull share one session state and one phone row.

## Key Decisions

- **Gate B (owner, 2026-12-24).** The RFC said that OTP-15 needs its own decision. The owner chose "Waive on OTP-14
  terms (Recommended)": debug and release Android builds may push real OTPs, the production extension stays without
  pairing, and Gate B stays `OPEN` and must be accepted before the app is used or published.
- An event that the policy blocks when it is offered is not queued. After an unlock the computer gets it by a pull.
- Each retransmission reads the policy and the remaining lifetime again. A newly blocked or expired event is dropped.
- An acknowledgement settles only the session it arrives on.
- A mutual removal started on the phone waits for the unanswered push, at most about 10 seconds, and no push
  starts meanwhile.
- Chrome counts a pushed event's lifetime from its arrival, as OTP2-REC-030a says. A repeat never extends it.

## Work decisions

Design: detailed — the send step, the acknowledgement order, the removal race and the single push owner could be built incompatibly from the RFC text alone.
Planning: detailed — the phone and Chrome parts meet in a loopback, and the push owner must switch in one step; the tasks-only opt-in is absent.
Execution: direct — later tasks use the interfaces of earlier ones, and one session can hold the whole change.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the frozen protocol settle the contract; the open choices are local.
- Reversible: holds — additive code, no stored data, no removed requirement, no migration.
- No staged review required: holds — the one Ask, Gate B, is answered; no owner instruction for staged review.
Re-check: holds (apply)
Batched review: 3 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds (apply)
- Batched review: 3 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- After the last unanswered retransmission the phone drops the reference and keeps the session open.
- A push that crosses Chrome's own removal request in the air ends that removal with the existing "no response"
  result, and the user can repeat it or remove the phone locally. The protocol allows no other record there.
- A malformed push is treated like a malformed pull answer: the session ends, an error is shown, and Chrome does not
  reconnect by itself.
- Chrome reconnects after a broken record sequence at most three times in a row without an answered pull, the same number
  as its other automatic attempts. A pull that was waiting then counts as interrupted, not as failed.
- A manual connect lifts the block that an earlier "Disconnect" put on automatic reconnects to that phone. Without this
  the repair of a lost push would silently not work after "Disconnect" and "Connect".
- After a push the phone's row says "Received a new code.".
- While the Gate B fixture is armed, a debug phone sends no real push, so that the evidence stays synthetic.
- A debug-only command drops the next push or the next acknowledgement. The issue asks for loss tests on real devices,
  and a real radio loss cannot be produced on request.
- The conformance inventory entry of the retransmission trace changes from deferred to executed. The protocol text and
  the fixtures stay as they are.
- The adb test push stays outside the queue, so a debug phone can have it unanswered beside a real push.
- Device runs: a repeated push makes Chrome end the session and reconnect, because the phone's end of a session does not
  drop the link. The first reconnect after a broken record sequence waits 5 seconds, not 1 (design D13).
- Branch review: Chrome also reconnects when a full session ends as idle, and when a pull is unanswered on a session
  that had acknowledged something. The second narrows the "No answer" scenario of `otp-protected-pull`. A lost record
  that no repeat reveals can take up to about 5 and a half minutes to repair, and a sleeping phone can be reconnected
  although nothing was lost (design D13).
- CI: the Zulu step and its Temurin fallback are written out in each job, not in a local action, because CodeQL reported
  that the release builders would run that action from the checked-out commit.
- Head review: a session that ends during the fan-out is logged as `push skipped=full`. Delivery is not affected; left
  as it is.
- The failed Windows prewarm result of OTP-08 stays as it is. This change does not resolve or waive it.

## Open Questions

None.

## Questions to the owner

### 2026-12-24: Gate B is still open for push

Question: OTP-15 makes the phone push each new real OTP to connected browsers. Gate B (38 rows) is `OPEN` with every
row `NOT RUN`. The waiver of 2026-12-24 covers OTP-14 only, and the RFC says OTP-15 needs its own decision. May OTP-15
push real OTPs before Gate B is accepted? Options: waive on the OTP-14 terms (recommended), debug builds only, or wait
for Gate B.

Answer: "Waive on OTP-14 terms (Recommended)".

### 2026-12-24: Task 5.4, macOS with the computer's Bluetooth off

Question: the row was not run, because turning the Mac's Bluetooth off also disconnects its keyboard and mouse. Options:
waive the row (recommended), run it with the owner at the Mac, or turn Bluetooth off remotely.

Answer: "Turn it off remotely". The owner then allowed Terminal to use Bluetooth. Run on 2026-12-25.

### 2026-12-25: CI cannot install the JDK (PR #231)

Question: 21 CI jobs failed because Eclipse Adoptium took its API offline during a security incident. Options: wait, or
switch the JDK source in a separate pull request.

Answer: "We have to switch to Azul Zulu. Can we use the new source together with the existing one and use it as
fallback?". Then: "Zulu first" and the same fallback in "All workflows", release and publish included, although another
vendor may produce different bytes. The change is in this pull request, so that it can pass.
