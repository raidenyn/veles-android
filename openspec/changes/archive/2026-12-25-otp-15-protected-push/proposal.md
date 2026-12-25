## Why

A paired computer gets codes only when it connects or when the user presses "Refresh codes". A code that arrives while the computer is connected stays on the phone, which is the most common case. This change lets the phone send each new code to every connected computer at once, without one slow or lost computer holding back the others or changing what the phone does. Gate B is still open; on 2026-12-24 the owner allowed real pushes before its acceptance, on the same terms as for the pull.

## What Changes

**New OTP while a computer is connected**
- From: the phone keeps the event until the computer pulls.
- To: the phone sends it to every open full session when the delivery policy allows it, and repeats it at most three times until that computer acknowledges it.
- Impact: non-breaking; the frozen protocol does not change.

**`push_event` in the production extension**
- From: no handler; the session ends.
- To: Chrome checks the event, merges it into the history and acknowledges it.
- Impact: non-breaking.

**Chrome after a broken record sequence**
- From: Chrome ends the session and stays disconnected until the user connects.
- To: it reconnects by itself, at most three times in a row without an answered pull.
- Impact: non-breaking; revoked, removed and failed phones stay disconnected as before. A manual connect now also ends the
  effect of an earlier "Disconnect", which until now blocked every automatic reconnect to that phone.

**Policy report from the phone**
- From: only as the answer to a blocked pull.
- To: also at the start of a full session, and before a push when the policy or phone state changed.
- Impact: non-breaking; Chrome already accepts it.

**Debug tools**
- From: the Chrome probe parses and acknowledges a push.
- To: the connector does; the probe only shows synthetic events. An armed Gate B fixture holds real pushes back. A
  new phone command drops the next push or acknowledgement.
- Impact: debug builds only.

Also:
- A mutual removal started on the phone waits for an unanswered push.
- The RFC records the owner's Gate B decision for this task.

Not included: delivery to a disconnected computer, stored queues, Chrome notifications, badge and layout (OTP-17), automatic copy (OTP-18).

## Capabilities

### New Capabilities
- `otp-protected-push`: which new OTP events the phone sends by itself, to whom, how delivery is confirmed or given up, and how loss is repaired.

### Modified Capabilities
- `otp-protected-pull`: an acknowledgement can settle a push; a broken record sequence interrupts a pull and does not fail it; the phone's row also shows a pushed code; the Gate B exception covers pushes.
- `otp-chrome-history`: how the lifetime of a pushed event is counted; a push can also fill the history.
- `protected-record-session`: the production extension has a handler for `push_event`.
- `synthetic-session-probe`: the connector parses and acknowledges pushes; the phone gets a debug command for record loss.
- `gate-b-history-fixture`: an armed fixture holds real pushes back.

## Impact

- Android: new push queue and fan-out in `delivery/`, a wider interface in `session/DeliveryRecords.kt`, one new send
  operation and session callbacks in `sharing/SessionHost.kt`, wiring in `sharing/SharingService.kt`, both
  `BuildSessionExtensions.kt`, and the debug receiver.
- Extension: `src/delivery/pull.ts`, `src/delivery/history.ts`, `src/connector.ts`, `src/connector/sessions.ts`, `src/connector/view-model.ts`,
  `src/debug/probe.ts`.
- Tests: the delivery loopback and the shared retransmission trace, now executed.
- Docs: `docs/android.md`, `docs/otp-12-gate-b-runbook.md`, an RFC amendment, and after the archive one capability page.
- No new dependency, permission, protocol change or stored data.
