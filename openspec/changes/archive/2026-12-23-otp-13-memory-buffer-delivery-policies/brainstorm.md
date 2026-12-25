## Design Summary

OTP-13 (issue #95, RFC section `### OTP-13` in `docs/rfcs/2026-08-21-otp-external-devices.md`) adds the
Android-side delivery domain between the existing notification path and the later protected transfers
(OTP-14 pull, OTP-15 push). Nothing is sent over Bluetooth by this change.

A new package `me.nagaev.veles.delivery` holds:

- **`DesktopDeliveryCoordinator`** (process singleton): the second consumer of a matched `OtpMessage`. It
  owns the buffer, the sharing on/off lifecycle and the check that runs immediately before a transfer.
- **`OtpEventBuffer`**: at most five events for at most ten minutes on `SystemClock.elapsedRealtime()`,
  each with a random 16-byte event id that never changes while the event lives.
- **`DeliveryPolicy`** (`UNLOCKED_ONLY` default, `DISPLAY_ON`, `ALWAYS`) evaluated over a fresh
  `PhoneState` (interactive, unlocked). The selected policy is one new field in the existing settings store.
- **`DeliveringOtpMessageHandler`**: runs the existing local handler first, then offers the message to the
  coordinator and contains every failure of it.

`SharingState` tells the coordinator synchronously when sharing is enabled or disabled. A debug-only adb
receiver reports the decision and event metadata, never OTP content, so the behaviour can be proven on a
real phone before OTP-14 exists.

## Outcome

Outcome: ready
Authority: the accepted RFC task `### OTP-13`, which `openspec/decision-policy.md` trusts as owner approval
for the scope it settles; for the open Gate B condition, the owner decision of 2026-12-23 in Key Decisions.
Assumptions:
- The listener and the sharing service share one process, so an in-memory singleton reaches both —
  `android/app/src/main/AndroidManifest.xml` declares no `android:process`.
- `Application.onCreate` runs before any service callback, so the coordinator is bound to the persisted
  sharing state before the first notification — Android application lifecycle; `VelesApplication` already
  injects there.
- Every enable and disable goes through `SharingState.setEnabled` — the only production callers are
  `SharingService.onStartCommand` (start and STOP) and `SharingCard`.
- `elapsedRealtime` counts deep sleep and resets at reboot — Android `SystemClock` contract; the session
  engine and `GateBFixture` already use it for expiry.
- `BigDecimal`, code, merchant and currency of a matched message can fall outside the frozen event bounds —
  `RegexMessageHandler` accepts any non-empty group; bounds are OTP2-REC-030 and OTP2-ENC-003 in
  `protocol/docs/veles-v1.md`.
- Real phones for the device run are reachable — `adb devices` on 2026-12-23 lists a OnePlus 6T and an
  NE2215, both Android 15 (API 35). Their installed debug builds have different signers, so the run uses the
  repository's fixture identity, which is a separate package.
Constraints:
- Memory only, no telemetry, no OTP in logs — RFC "Permanent privacy constraints", "Memory-only OTP
  buffer", "Safe observability"; OTP2-REC-030a.
- Local notification behaviour unchanged; desktop failure never suppresses or delays it — RFC "Existing
  Android OTP path".
- The coordinator contains no Android Bluetooth API — RFC "Desktop delivery coordinator".
- Unit tests use injected clocks, never sleep — `.agents/rules/repo-no-time-based-tests.md`.
- Android behaviour is run on a real device or emulator before done —
  `.agents/hooked-rules/repo-real-device-testing.md`.
- Compare signing certificates before `adb install -r`; never clear data or regenerate keys —
  `android/AGENTS.md`, `.agents/rules/repo-signing-keys.md`.
- Debug hooks never reach release — `releaseHookGuard` in `android/app/build.gradle.kts`.
- A new capability needs a wrapper page and a navigation entry — `docs/AGENTS.md`,
  `docs/documentation-site.md`.

## Approach and alternatives

Chosen: a process singleton fed synchronously by a composed `OtpMessageHandler`.

- **Buffer owned by `SharingService`** — rejected: the RFC separates matching from the foreground-service
  lifecycle, and Bluetooth off or permission loss stops the service while sharing stays enabled, which
  would lose events the RFC keeps until expiry.
- **Coordinator observes `SharingState.enabled` as a flow** — rejected: `StateFlow` conflates a quick
  disable and enable, so the mandatory clear could be missed.
- **Expiry only when read** — rejected: with no reader an OTP would stay in memory past ten minutes. A timer
  loop purges as well. The read check stays authoritative because no code runs while the CPU is suspended.
- **`AlarmManager` for the purge** — rejected: Doze defers it, it adds a binder call to the notification
  path, and a timer loop with a 30-second step already bounds the delay after a wake.

## Key Decisions

- **Gate B (owner, 2026-12-23).** The RFC lets real OTP integration start only after Gate B evidence is
  accepted, and `docs/gate-b/matrix.json` still says `decision: OPEN`. Asked in the thread, the owner chose
  "Waive for OTP-13 only (Recommended)". The waiver covers holding real OTPs in phone memory in OTP-13. Gate B
  stays open and still blocks OTP-14, the first real transfer.
- "Sharing enabled" is the persisted user choice, not the live availability. Bluetooth off, permission loss
  or a stopped service keeps the buffer; Stop, or turning sharing off in the card, clears it.
- "Unlocked" means no lock screen is showing and the device is not locked: `!isKeyguardLocked` and
  `!isDeviceLocked`. A swipe-only lock screen therefore counts as locked.
- An event is expired as soon as its remaining lifetime is under one whole second, because the protocol
  forbids a delivered lifetime of 0. The reported lifetime is the floor in seconds, 1..600.

## Work decisions

Design: detailed — locking, lifecycle order and the interface OTP-14 and OTP-15 build on could be decided incompatibly from the RFC text alone.
Planning: detailed — tasks depend on each other's interfaces, and the wiring order protects the local notification; the tasks-only opt-in is absent.
Execution: direct — each task builds on the previous one's interfaces, so no independent split exists.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC settles scope and limits; the open choices are local to one new package.
- Reversible: holds — additive code and one additive settings field; no removed requirement or migration.
- No staged review required: holds — the one Ask, Gate B, is answered; no owner instruction for staged review.
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Identical matched messages that arrive while the first is still buffered count as one event: it keeps its
  id and expiry. The local notification already treats equal messages as one, and a repeating notification
  (issue #67) could otherwise push four other OTPs out of the buffer.
- A message outside the frozen event bounds (code 1..16 bytes, merchant up to 64 bytes, currency three
  A-Z letters, amount scale 0..8 and unsigned 64-bit) is not buffered at all, since no endpoint may accept or
  shorten it. The local notification still appears. Long Thai merchant names can hit the 64-byte limit.
- Test-screen messages that match a template are buffered like any matched OTP, as the local path does.
- `delivery_policy` is an additive field in the settings file. An unreadable or unknown value means
  `Unlocked only`. Its selection screen belongs to OTP-16.
- Found while planning: in release builds R8 renames the settings fields that protobuf looks up by name, so the
  stored policy and the existing auto-copy setting would fail. One keep rule fixes both; it is part of this change.
- The RFC gets a dated amendment that records the owner's Gate B waiver for OTP-13.
- Device run: test notifications posted from the shell were not redacted on either phone, although the NE2215
  refused the sensitive-notifications app-op and the app kept showing its card. The run therefore does not
  cover reading a redacted bank notification, which this change does not touch.
- Device run: the fixture package on the OnePlus 6T had sharing enabled from an earlier run; it was stopped
  at the end, as the plan says. The R8 check used a local `.otp13rel` release build signed with the fixture
  key, uninstalled afterwards.
- Three low review findings are left open: no automated check that R8 keeps the settings field names;
  `docs/android.md` does not say that a message outside the field bounds is not buffered; no test covers
  the production wiring.

## Open Questions

None.

## Questions to the owner

### 2026-12-23: Gate B is still open

Question: the RFC allows real OTP integration only after Gate B evidence is accepted; the matrix says `OPEN`
and every row is `NOT RUN`. Options: waive for OTP-13 only (recommended; Gate B still blocks OTP-14), build
it without wiring it in, or wait for Gate B.

Answer: "Waive for OTP-13 only (Recommended)".
