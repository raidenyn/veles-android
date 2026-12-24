## Design Summary

OTP-16 (issue #98, RFC section `### OTP-16` in `docs/rfcs/2026-08-21-otp-external-devices.md`) gives Android
users the product UI for desktop sharing. Today a Home card starts and stops the Bluetooth transport, and
pairing, the device list and revocation exist only on a debug screen.

- **Home card** "Desktop Sharing": status only; a tap opens the Connections screen. No fourth bottom tab.
- **Connections screen**, a full-screen route with a back button, top to bottom:
  1. a switch for the stored preference, and separately the actual service state with one fitting action
     (allow permission, open app settings, turn on Bluetooth, start again);
  2. when trust cannot be read: what happened, and a confirmed reset;
  3. Pair device: a six-digit code with a countdown, then expired, finishing, failed, or paired with the
     fingerprint to compare;
  4. paired devices in two groups, connected and not connected; a tap opens the details with Remove;
  5. when codes may be sent: the three delivery policies.
- **Foreground notification** opens the Connections screen and shows the number of connected devices. It never
  shows a code, a label or OTP data.

The transport packages expose one facade, `sharing.DesktopSharing`; the new package `connections/` holds the
view model and UI. Paired devices can be listed and removed while sharing is off.

## Outcome

Outcome: ready
Authority: the accepted RFC task `### OTP-16`, which `openspec/decision-policy.md` trusts as owner approval
for the scope it settles. It is also what allows release builds to open a pairing window; the present ban in
`openspec/specs/pairing-debug-harness/spec.md` was the interim state until the final UI ("The final UI belongs
to OTP-16/17", OTP-11 brainstorm).
Assumptions:
- Closing of an authenticated session can be observed without changing `SessionHost` — `teardownLocked` sets
  `ended` first and then calls the existing `onSessionClosed` callback, and `hasOpenSession` ignores ended
  generations (`sharing/SessionHost.kt`).
- Every trust write of the service goes through `ResettingTrust` — `SharingService.sessionHost` hands that one
  object to the host, the pairing endpoint, the activation engine and the coordinator.
- `peers()` must not be polled: each call is a write transaction — `TrustRepository.update` always calls
  `TrustStorage.transaction`, which always `put`s the row (`trust/TrustDatabase.kt`).
- A second repository instance is safe for offline use — "SQLite transactions serialize readers and writers,
  including across repository instances" (`trust/TrustDatabase.kt`); the debug receivers already do this.
- The reason why the window closed is not available today — `PairingWindow` only answers open or closed; a
  verified `cB` and a cancel both call `cancel()` (`pairing/PhonePairingMachine.kt`).
- The pair fingerprint reaches the UI layer once, after the durable record — `onPairFingerprint` in
  `PhonePairingMachine.kt`; its display form is fixed by OTP2-REC-011 (`3D9F 07B2 C41A`).
- Compose UI tests run only as instrumented tests, in CI on an API 33 emulator — no Compose test artifact on
  the unit-test classpath in `android/app/build.gradle.kts`; `docs/ci.md`.
- Real phones are reachable — `adb devices` on 2026-12-24 lists a OnePlus 6T and an NE2215, both API 35.
  The Mac was asleep at that time; the end-to-end run needs a computer with Chrome (see `tasks.md`).
Constraints:
- No fourth bottom destination; Chrome trust stays separate from companion association — RFC OTP-16
  Exclusions, "Sensitive-notification access".
- The code is on-screen text only: never in a log, broadcast, notification or view-model snapshot —
  `openspec/specs/pairing-debug-harness/spec.md`, "Code readout never logged".
- Fail-closed text never suggests that trust is erased automatically; the reset runs only on a user action —
  `openspec/specs/trust-store-failure-recovery/spec.md`.
- Selection of a peer is by installation id only — `openspec/specs/peer-revocation/spec.md`.
- App code reaches the transport packages only through the reviewed list in `TransportBoundaryTest`, and no OTP
  code or data may cross — `android/app/src/test/java/me/nagaev/veles/sharing/TransportBoundaryTest.kt`.
- No debug string in release — `releaseHookForbidden` in `android/app/build.gradle.kts`; the new copy must avoid
  each listed string (for example "Pairing code", "Revoke peer", "Reset identity", "Reset failed").
- `BuildSessionExtensions.detach()` stays the first statement of `shutdownSessions()` — `ShutdownOrderTest`.
- Unit tests use injected or virtual clocks — `.agents/rules/repo-no-time-based-tests.md`.
- Real device run before done — `.agents/hooked-rules/repo-real-device-testing.md`; compare signing certificates
  before `adb install -r`, never clear data — `android/AGENTS.md`.
- A new capability needs a wrapper page and a navigation entry — `docs/AGENTS.md`.

## Approach and alternatives

Chosen: a facade in the transport package that joins the running service with an offline fallback, and a
separate UI package.

- **UI inside `sharing/`** — rejected: the policy setting is app code, which the boundary test bars from the
  transport packages, and rightly so.
- **Bind to the service** — rejected: the service exists only while sharing runs, but devices must be
  removable while it is off. Debug builds already use an in-process handle.
- **Poll the peer list each second, as the debug screen does** — rejected: each read writes the database. A
  change counter triggers reads; only the countdown ticks.
- **One process-wide trust repository** — rejected: the repository is bound to the service's activation proofs,
  and replacing that is a larger security change for no visible gain.

## Key Decisions

- The switch shows the stored preference and nothing else; the text below it shows the actual state.
- Blocked states are checked again when a screen returns to the front and when Bluetooth changes, so old text
  does not stay. This fixes the second point of #208; the first point stays there.
- Remove is one confirmed action. With a live session the other device is asked to forget this phone too, for
  at most 10 seconds; the local record is deleted in every case. The result says whether the other device
  may still list the phone.
- Work that changes trust runs in the application scope, so leaving the screen cannot stop it halfway. If the
  service starts during an offline change, the change is repeated on the new owner.
- `Always` needs a confirmation, because it lets a locked phone send codes. The other two do not.
- The window with the code is marked secure only while a code is shown.
- The screen makes no statement that codes already arrive on the computer, since OTP-14 and OTP-15 do that.

## Work decisions

Design: detailed — the facade, the pairing phases and the online/offline ownership could be decided incompatibly from the text alone.
Planning: detailed — tasks depend on each other's interfaces, and the tasks-only opt-in is absent.
Execution: direct — each task builds on the previous one's interfaces, so no independent split exists.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC settles scope and behaviour; the open choices sit behind one new facade.
- Reversible: holds — no removed or renamed requirement, no data or install migration.
- No staged review required: holds — no planned work meets an Ask or Stop row; no owner instruction for staged review.
Re-check: holds
Batched review: 3 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 3 rounds, clean
- Re-check: holds (apply)
- Executor: direct plan, executed inline by the session (superpowers:executing-plans), since every task builds on the previous one.
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for the head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Release builds can now open a pairing window, only from the Connections screen. No OTP is sent by this change.
- The reset of unreadable trust is offered in release builds, only when trust cannot be read.
- Opening the Connections screen reads the trust store, which creates the phone's local identity on first use.
- The limit of eight simultaneous links gets no message of its own here; OTP-19 owns capacity.
- User documentation stays with OTP-22; developer docs that name the old card are updated here.
- OTP-14 (#96) is planned at the same time and may also touch `SharingService`; whichever merges second
  resolves the overlap.
- Apply: review added "Removing…" and pinned the result notice above the list; "Removing…" also shows during a reset,
  which removes every pairing.
- Apply: the connections screen instrumented tests ran on a phone under the isolated id `.otp16test`, because the
  local API 37 emulator cannot run Espresso; CI runs them on API 33.
- Apply: `docs/dev/specs/connections-screen.mdx` is added in the archive commit, since it imports the archived spec.
- Apply: the computer run paired through the extension's debug panel, the only pairing UI the extension has today.

## Open Questions

None.
