## Context

The authenticated session (OTP-09), pairing (OTP-10), removal (OTP-11) and the phone's OTP buffer (OTP-13)
exist. Nothing connects the buffer to the session. In both apps a session handler implements
`ApplicationHandler`, and a composite calls every child that handles a record type.

The protocol is frozen: OTP2-REC-030 to 035 in `protocol/docs/veles-v1.md`. `RecordCodec` and `record.ts` already
check the fixed-size bodies (`pull_request`, `event_ack`, `phone_policy_state` length, policy value and
reserved bits). Event payloads and the rest of the policy flags are left to the handlers.

`brainstorm.md` holds the constraints, the owner's Gate B decision and the rejected alternatives.

## Goals / Non-Goals

**Goals:**
- One production path for a pull, used by release and debug builds.
- Chrome never shows an event longer than the phone allows.
- A failure on one phone does not affect another.

**Non-Goals:**
- Push, unsolicited policy notices from the phone, delivery bookkeeping (OTP-15).
- Session-storage history, badge, copy, source phone, layout (OTP-17, OTP-18).
- Any change to the protocol, its fixtures or stored data.

## Decisions

### D1: The transport declares the interface, the delivery package implements it

`session/DeliveryRecords.kt` declares:

```kotlin
interface DeliveryRecordHandlerFactory {
    fun create(installationId: () -> ByteArray): ApplicationHandler
}

@EntryPoint
@InstallIn(SingletonComponent::class)
interface DeliveryRecordsEntryPoint {
    fun deliveryRecords(): DeliveryRecordHandlerFactory
}
```

`SharingService.sessionHost()` gets the factory through the entry point and passes
`identities::currentOrEmpty`. No transport file names OTP code, so `allowedFromTransport` in
`TransportBoundaryTest` does not change. `allowedIntoTransport` gains only the exact names that
`delivery/OtpPullHandler.kt` and `delivery/di/DeliveryModule.kt` use.

### D2: The phone's answer

`OtpPullHandler` handles `pull_request` and `event_ack`. It takes `recent: suspend () -> DeliveryDecision`
(production: `coordinator::recentEvents`). `forSession` reads the installation id once; an id that is not 16
bytes rejects every record.

| Decision | Answer |
|---|---|
| `Eligible(events)` | `pull_events` with the events in the coordinator's order; count 0 when empty |
| `Blocked(policy, state)` | `phone_policy_state`: policy ordinal; bit0 interactive, bit1 unlocked, bit2 clear, bit3 set |
| `Disabled` | `SessionReject`, which ends the session; no record is sent |

The coordinator reads policy, phone state and expiry inside the call, and the handler replies directly after it.
The handler overwrites the event body with zeros after `reply` returns, because the engine has sealed it by then.

`event_ack` must be 32 bytes and start with this phone's installation id, else `SessionReject`. Any event id is
then accepted and changes nothing. A pull does not remove events, so a lost answer or lost acknowledgement is
repaired by the next pull.

Log lines hold only the outcome, the event count and the policy name.

### D3: One responder per pull in debug builds

`BuildSessionExtensions.applicationHandler(context, delivery): ApplicationHandler` receives the production
handler. Release returns it unchanged. Debug returns `GateBPullRouter(delivery, fixture)`, or `delivery`
alone when the store has no identity. Only this one child of the composite handles pull records.

The router reads the fixture's mode once per pull: armed → fixture, else → production. It logs
`pull answered=fixture` or `pull answered=buffer`. An acknowledgement goes to the fixture when its installation
id is the fixture's and the fixture owns the event id, else to the production handler, which checks the
installation id itself. The router refuses only a body that is not 32 bytes. It must not judge the installation
id: the fixture keeps the id from the service start, and an identity reset changes the id while the service runs.

`SyntheticProbeHandler` becomes `SyntheticEventSource`. It keeps `next()` for the adb push and loses its record
handling and its acknowledgement ledger, whose result nothing reads.

### D4: Chrome modules

New folder `web-extension/src/delivery/`; none of its files touches `chrome.*` or the connector.

- `records.ts`: strict decoder and the acknowledgement encoder. The decoder checks every OTP2-REC-030 bound,
  an exact length, at most five events, the expected phone id in every event and no repeated event id.
  `decodePolicyState` also requires bit2 to equal the policy evaluation.
- `history.ts`: `OtpHistory` (D5).
- `pull.ts`: `PullClient` (D6).

The debug probe drops its own decoder and uses `records.ts`.

### D5: History and expiry

`OtpHistory` holds `Map<phoneId:eventId, entry>`. Clocks and timers are injected.

- `begin(phoneId)` returns an anchor: both clock readings at the moment of the request, plus the phone's and
  the store's generation numbers.
- `merge(anchor, events)` sets each expiry to anchor + remaining lifetime on **both** clocks
  (`performance.now()` and `Date.now()`). An event is expired as soon as either clock says so. The monotonic
  clock covers a changed system time. The wall clock covers a sleeping computer. When the wall clock reads less
  at the merge than at the anchor, the wall expiry counts from that lower reading, so a step back during a pull
  cannot lengthen a lifetime.
- An event with lifetime 0 is never stored. An event already stored keeps the earlier expiry on each clock.
- After a merge, expired entries go first. While more than five remain, the entry with the earliest monotonic
  expiry goes; ties go by key order.
- When the wall clock reads more than 2 seconds below the highest value seen, all entries are dropped, because
  the time asleep can no longer be bounded. Smaller corrections are ignored. The next pull restores live events.
- `removePhone(id)` and `clear()` raise the generation. A merge with an older anchor changes nothing, so an
  answer still in progress cannot restore cleared codes.
- A timer purges at the next expiry, and at least every 30 seconds while entries exist. Every read purges first.
  The page also purges when it becomes visible, because Chrome slows timers in background tabs.

### D6: The pull client

One `PullClient` per connector. `handlerFor(handle, phoneId)` returns the session's handler for `pull_events`
and `phone_policy_state`.

- **Start:** for a `full` session, `unprompted()` registers an outstanding pull and returns one `pull_request`.
  Other session classes return nothing.
- **Refresh:** `pull(handle)` sends another request. While one is outstanding it returns the same promise, so at
  most one is ever unanswered.
- **Answers:**

| Record | Outstanding pull | Result |
|---|---|---|
| valid `pull_events` | yes | merge, settle, then one `event_ack` per event, also for lifetime 0 |
| `pull_events` | no | session ends |
| policy state, bit3 set, not eligible | yes | settle as blocked |
| policy state, bit3 set, eligible | yes | session ends: it claims to refuse and to allow |
| policy state, bit3 clear | any | accepted, settles nothing |
| policy state, bit3 set | no | accepted, changes nothing |
| malformed `pull_events` or policy state | any | session ends, nothing merged or acknowledged |

- **Cleared during the answer:** when `history.merge` reports a stale anchor, nothing is stored or acknowledged, the
  promise rejects with the fixed text for a cleared pull, the pull state is removed and `onFailed` does not run. The
  revocation or reset that cleared the history ends the session.
- **No answer in 10 seconds:** the pull fails and the session is closed.
- **Session end:** `SessionManager` gets a second callback, `onSessionEnded(handle, reason)`, which `terminate`
  calls exactly once for every session. The present `onSessionClosed(sessionId)` stays as it is and cannot serve
  here: it is skipped when the engine ended the session, because the engine has erased the session id by then.
  An outstanding pull ends as
  *interrupted* for `link_lost`, `connection_closed`, `port_closed`, `closed`, `revoked`, `removal`,
  `removal_timeout`, `send_failed`, `idle` and `resource_exhausted`. Any other reason, such as `app_error`,
  is a *failure*.

A failure calls `onFailed(handle)`. The app adds the handle to `sessionFailedHandles`, so the lost link starts no
automatic reconnect, and shows a new retryable failure `pull_failed`. An interruption keeps today's automatic
reconnect, whose new session pulls again.

A phone handler that refuses a record closes the link without an `app_error`, so Chrome sees a lost link and
reconnects. That is accepted: the handler refuses a valid pull only when sharing is disabled, which also stops
the service, or when the phone has no identity, which already fails authentication.

- **Mutual removal:** while a removal waits for its response, any other record ends the session. So
  `ConnectorApp.removePeer` first waits until an outstanding pull of that phone has ended, at most 10 seconds.
  From the removal request on, `pull(handle)` rejects without sending and `canRefresh` is false.

### D7: Clearing

| Event | Effect |
|---|---|
| revoke, mutual removal | `removePhone`, through the coordinator's existing `historyCleanup` hook |
| identity reset, trust-store failure | `clear` |
| native port closed, for any reason | `clear`, by the RFC's failure rules |
| page end | `clear` and timers cancelled |
| disconnect of one phone | nothing; events stay until they expire |

### D8: What the page shows

`ConnectionRow` gains `pullText` and `canRefresh`. `ConnectorViewModel` gains `recentCodes`. The page gets a
"Recent codes" section with one plain line per event: code, merchant when present, amount and currency.
Amounts are formatted from the integer and scale as text, never through a floating-point number.

| Pull state | Text |
|---|---|
| pulling | `Requesting recent codes…` |
| received | `Received 1 recent code.` / `Received N recent codes.` |
| empty | `No recent codes on this phone.` |
| blocked, unlocked only | `The phone does not share codes while locked. Unlock it, then refresh.` |
| blocked, display on | `The phone does not share codes while its display is off. Turn it on, then refresh.` |

A pull whose events all have lifetime 0 counts as empty. An empty list shows `No recent codes.` Diagnostics
receive nothing from this path.

### D9: Debug hooks

`velesDebug.pull()` and `pullAll()` call `ConnectorApp.pullRecent(handle)`. `pull()` rejects its promise unless
exactly one event came back; the session stays open. A blocked answer rejects both with the policy name. An event
counts as synthetic when its merchant is `Veles synthetic` and its currency `XTS`. For any other event the hook
returns ids and lifetimes, replaces code and merchant with `[redacted]` and the amount with 0, and shows
nothing in the readout.

### D10: Only the production extension stays unpaired while Gate B is open

The bundle test forbids the pairing panel in the production extension. The Android release build is not held
back: the owner widened the Gate B waiver on 2026-12-24, after the head review found that OTP-16 (#211) lets a
release build pair from the Connections screen. No test guards Android release pairing.

## Risks / Trade-offs

- [The phone answers, then locks before the record leaves] → Accepted: the protocol asks for the check
  immediately before the answer.
- [Chrome drops an event up to a transfer time early] → Accepted; the opposite error would break the lifetime rule.
- [Existing connector tests see an extra record after connect] → The shared test harness answers the opening
  pull in one helper; no production switch is added for tests.
- [An older phone build without the handler answers `app_error`] → Shown as `pull_failed`, with no reconnect loop.
- [Debug builds hold real OTPs in Chrome memory while Gate B is open] → The owner accepted this. Hooks hide real
  content; D10 covers only the production extension.
- [A new shared bundle chunk] → The bundle test's file list is updated on purpose.

## Migration Plan

None. No stored data changes. Reverting the change restores the earlier behaviour; an extension and a phone of
different versions fail closed.

## Open Questions

None.
