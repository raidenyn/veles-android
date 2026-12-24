## Why

Since OTP-13 the phone holds recent OTPs in memory, but a paired computer cannot get them: release builds end the session on a pull request, and debug builds answer with synthetic data. This change delivers the first real transfer. It also covers codes that arrived while the computer was disconnected, which OTP-15's push cannot do. Gate B is still open; the owner waived it for this change on 2026-12-24, first for debug builds only, then, the same day, for Android release builds too.

## What Changes

**Pull request on the phone**
- From: no production handler; release builds end the session, debug builds answer with a synthetic event.
- To: the phone checks the delivery policy and expiry at that moment and answers with up to five events, an
  empty list, or a policy report.
- Impact: non-breaking; the frozen protocol does not change.

**Chrome after a connection opens**
- From: the connector requests nothing.
- To: it pulls after every authenticated connect or reconnect and on "Refresh codes", merges the events,
  acknowledges them, and lists them until they expire.
- Impact: non-breaking.

**Debug builds**
- From: the synthetic probe answers pulls unless the Gate B fixture is armed.
- To: the production handler answers unless the fixture is armed. The probe keeps its adb push.
- Impact: the Gate B runbook changes in the places that described probe answers.

Also:
- A bad or missing answer ends only that phone's session and shows an error.
- Chrome keeps at most five events for all phones together, in page memory only.
- The production extension stays without pairing while Gate B is open, and the RFC records the waiver.

Not included: push (OTP-15), session-storage history, badge, copy and final layout (OTP-17), automatic copy (OTP-18).

## Capabilities

### New Capabilities
- `otp-protected-pull`: how a paired computer requests recent OTP events, what the phone answers, and how failures stay within one session.
- `otp-chrome-history`: which received events Chrome keeps, for how long, and what clears them.

### Modified Capabilities
- `protected-record-session`: production builds now have a handler for the pull records; `push_event` still has none.
- `synthetic-session-probe`: the probe no longer answers pulls; the debug pull hooks use the production pull and hide real OTP content.
- `gate-b-history-fixture`: when the fixture is not armed, the production handler answers.

## Impact

- Android: new handler and encoder in `delivery/`, a factory interface in `session/`, wiring in
  `sharing/SharingService.kt`, both `BuildSessionExtensions.kt`, and the debug probe and router.
- Extension: new `src/delivery/`, wiring in `src/connector.ts`, `src/connector/sessions.ts`,
  `src/connector/view-model.ts`, `connector.html` and `src/debug/probe.ts`.
- Tests: a new Kotlin and TypeScript loopback, added to `sessionLoopbackCheck` in the root `build.gradle.kts`.
- Docs: `docs/android.md`, `docs/otp-12-gate-b-runbook.md`, an RFC amendment, and after the archive two
  capability pages with their `docs.json` entries.
- No new dependency, permission, protocol change or stored data.
