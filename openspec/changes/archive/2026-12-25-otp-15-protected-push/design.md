## Context

OTP-13 buffers OTP events on the phone, and OTP-14 answers a computer's pull. Nothing sends an event by itself.
`SessionHost` runs one engine per connection and serializes its work in one queue ("step") per session.
`ApplicationHandler` instances exist per session and see inbound records only.

The protocol is frozen: OTP2-REC-013 and 030 to 035 in `protocol/docs/veles-v1.md`. `brainstorm.md` holds the
constraints, the owner's Gate B decision and the rejected alternatives.

## Goals / Non-Goals

**Goals:**
- Every new eligible OTP is offered to every open full session, each on its own.
- No OTP content waits anywhere between the buffer and the encryption.
- Only a computer's acknowledgement counts as delivery.
- A lost push or acknowledgement repairs itself without the user, also when Chrome ended the session.

**Non-Goals:**
- Delivery to a disconnected computer, stored queues, delivery reports to the user.
- Chrome notifications, badge, copy, layout (OTP-17, OTP-18).
- Any change to the protocol text, its fixtures or the sequence rule.

## Decisions

### D1: What the transport declares

`session/DeliveryRecords.kt` replaces `DeliveryRecordHandlerFactory` with:

```kotlin
/** Runs [records] inside the session's own step and seals what it returns at once. */
fun interface RecordSender {
    /** False when nothing reached the transport. */
    suspend fun send(records: suspend () -> List<UnpromptedApplication>): Boolean
}

/** What happens to authenticated sessions; [sessionId] is the session id prefix in hex. */
interface SessionEvents {
    /** A full session is open. Must not suspend or block. */
    fun opened(sessionId: String, sender: RecordSender) = Unit

    /** Any authenticated session ended. Must not suspend or block. */
    fun closed(sessionId: String) = Unit

    /** Returns when no push of the session is unanswered. */
    suspend fun settled(sessionId: String) = Unit
}

interface DeliveryRecords : SessionEvents {
    val handler: ApplicationHandler
    fun stop()
}

interface DeliveryRecordsFactory {
    fun create(installationId: () -> ByteArray, scope: CoroutineScope, pushAllowed: () -> Boolean): DeliveryRecords
}
```

No transport file names OTP code. `allowedIntoTransport` in `TransportBoundaryTest` gains only the exact names that
the new delivery files use.

### D2: The send step

`SessionHost` replaces its `onSessionClosed` parameter with `events: SessionEvents`, because detekt allows no eighth
constructor parameter. `SharingService` passes an object that forwards to delivery and keeps today's two actions on
close (proof cleanup, `SharingRuntime.changed()`).

`opened` is called for class `full` only, after the session's own unprompted records were sent, inside the
authentication step. An event that was buffered earlier is therefore covered by Chrome's opening pull, whose request
is handled in a later step.

The new step `Prepared` runs under the session's mutex:

1. If the session is gone, or a removal was requested (`live.removal != null`), the result is false and the callback
   does not run.
2. It calls `records()`. An empty list gives false.
3. It checks `live.removal` again, because `records()` suspends while it reads the policy and a removal can be requested
   meanwhile. If one was, it overwrites the bodies with zeros and gives false.
4. It sends the list through the existing `sendUnprompted`, which checks the session again, seals, enqueues and
   overwrites the bodies with zeros.

Nothing suspends between the callback's policy check and the seal, except the engine's own calls. The callback marks its
push as unanswered before it returns (D3). So a removal requested after step 3 finds an unanswered push and waits for it. A `false` from the
transport ends that session, as for every other record.

The existing `sendApplication` keeps its behaviour for the debug tools.

### D3: The queue of one session

`PushQueue` is a plain class with an injected clock. It holds event ids only: at most 16 waiting and unanswered
together. The transport's own limits for sealed records (16 messages and 16 KiB per computer, 128 and 128 KiB in
total) stay as they are. Eight connections with 16 ids each cannot exceed 128.

| Call | Effect |
|---|---|
| `add(id)` | appends; a known id is ignored; false when full, so the newest is not queued |
| `due()` | the id to send now: the unanswered one 10 s after its last send while fewer than 4 sends were made, or the first waiting one when none is unanswered; else null |
| `sent(id)` | the id is unanswered from now; counts the send |
| `giveUp()` | removes and returns the unanswered id when 10 s passed after its 4th send |
| `drop(id)` | removes it |
| `settle(id)` | removes it; true when it was unanswered |
| `close()` | removes everything; later calls change nothing |

`idle` is a `StateFlow<Boolean>`: true while no push is unanswered.

`sent(id)` is called inside the send step, before the record is sealed. The acknowledgement is handled in a later step
of the same session, so it can never arrive before the queue knows about the send.

### D4: The worker of one session

`PushSession` has one coroutine per open full session. It sends the policy notice, then repeats: give up what is
exhausted, send what is due, wait. It wakes on a new id, on a settled push, and every second while a push is
unanswered. With nothing unanswered it does not wake at all.

The callback for one id, run in the send step:

1. If pushes are held back (D8), drop the id.
2. Ask the coordinator for the event. `Disabled`, `Blocked` or no event: drop the id.
3. If policy or phone state differ from the last notice of this session, put a new notice first.
4. Mark the id as sent and return the notice and `push_event`, encoded with the lifetime left now.

A failed settings read drops the id and is logged by its class name; the session stays. A send that returned false
drops the id. All of this repeats for a retransmission, so a phone that locked in between sends nothing.

### D5: The fan-out

`DesktopDeliveryCoordinator` calls its listeners with the event id after the buffer returned `ADDED`, outside its lock.
`PushFanOut` takes a snapshot of the open sessions at that moment and puts both into a bounded channel. One coroutine
reads the channel, asks the coordinator whether the event may be delivered now, and adds the id to every session of the
snapshot. A blocked event is not added. The caller, which is the notification path, never waits.

Sessions share only this local check. A session that is slow, dead or ended affects its own worker only.

`PushFanOut` ends with the sharing service: it removes its listener, and the service cancels its scope. Disabling
sharing empties the buffer, so an id that is still queued finds no event.

### D6: Acknowledgements

`OtpPullHandler` keeps its checks and reports to a small interface that the fan-out implements:

```kotlin
internal interface PullObserver {
    fun acknowledged(sessionId: String, eventId: String)
    /** A pull was answered with a blocked policy report. */
    fun blocked(sessionId: String)
}
```

`blocked` makes the session forget its last notice, so the next push is preceded by a new one. The fan-out settles the id in that
session only. An acknowledgement of a pulled event settles a push of the same event too, as the contract requires,
and removes it when it still waits. An unknown id or an ended session changes nothing. An acknowledgement from an
earlier session cannot be opened by a new one, because the keys differ.

### D7: Mutual removal

After `removal_request` no other record may travel, and a late acknowledgement would end the removal without a result.
`requestRemoval` therefore sets `live.removal` first, which stops new pushes and retransmissions (D2, step 1). Then it
awaits `events.settled`, and only then queues the request. An unanswered push ends by its acknowledgement, or when its
next retransmission is refused, about 10 seconds after its last send. If the session ends meanwhile, the existing result
"no response" is returned. If the caller is cancelled while it waits, `live.removal` is reset.

### D8: Debug builds

- `BuildSessionExtensions.pushAllowed()` is false while the Gate B fixture is armed, and always true in release builds.
- `RecordFaults` wraps the transport and the listener. After `DROP_NEXT` with `push` or `ack` it swallows exactly one
  outbound `push_event` or inbound `event_ack` and reports success, as a radio loss after the local callback does. It
  reads only the record type in the plain header. The release versions of both wrappers return their argument.
- The Chrome probe keeps its readout as an observer of `push_event`. It sends nothing. It runs after the connector's
  handler, so it never sees a malformed event.

### D9: Chrome

`PullClient` also handles `push_event`; it stays the one owner of the session's delivery state.

- The session remembers the history's generation numbers from its start. For a push, `history.arrived(opened)` returns an
  anchor with the current clocks and those numbers, so a push that is processed during a revocation restores nothing.
- A malformed event ends the session through the same path as a malformed pull answer.
- Merge, then acknowledge, also for a known event and for lifetime 0. A stale anchor stores and acknowledges nothing.
- An outstanding pull stays outstanding.
- With no pull outstanding and a lifetime above 0, the state becomes `{ kind: 'pushed' }`, shown as
  `Received a new code.`.

### D10: Loss and recovery

| Loss | What follows |
|---|---|
| push lost after the phone's callback | 10 s later the retransmission has the next number; Chrome sees a gap and ends the session |
| acknowledgement lost | the phone repeats the push; Chrome merges nothing new and acknowledges; the phone sees a gap and ends the session |
| record repeated, reordered or damaged | the receiver ends the session |
| one fragment lost | the transport never completes that record or closes the link; the next record shows the gap |
| computer connected but silent | three retransmissions, then the reference is dropped; the session ends when the link is lost or refuses a write |

In all but the last case Chrome opens a new session by itself, and its opening pull returns what is still live. When the
phone closed the link, the existing automatic reconnect does this; when Chrome closed it, D12 does. The sequence check is
not relaxed. The 180-second idle limit does not end a session with a silent computer, because the phone's own heartbeats
count as activity; its queue is bounded by the drop.

### D11: Log lines

The phone logs `push sent`, `push repeated`, `push acked`, `push dropped=<unacknowledged|blocked|gone|held|unsent>`,
`push skipped=<blocked|full|busy|held>` and `push failed=<class>`. No line holds an event id, a peer id or content.

### D12: Reconnect after a broken record sequence

A Chrome engine ends its session with the reason `record_invalid` when a record cannot be opened at its expected place: a
gap, a repeat, a changed order or a damaged record. Today `SessionManager` then disconnects the link itself,
and `handleChange` treats that as intended.

- `PullClient` counts `record_invalid` as an interruption, so a waiting pull does not mark the link as failed.
- `ConnectorApp` handles the end of a session in one method. For `record_invalid` on a session that `PullClient` knows, which is
  always a full one, it puts the handle into `brokenRecordHandles`, unless that phone has used up its count.
- When the link disappears, `handleChange` accepts such a handle although its last status is `disconnecting`. All earlier
  exclusions keep their place and win: removal hold, pairing, the user's disconnect, a phone the user disconnected, a failed
  session.
- A session that was waiting for a removal response is never marked. The phone may have deleted its record already, and its
  response is then the record that shows the gap. `SessionManager.terminate` clears the removal and forgets the session before
  it reports the end, so it reads this first and passes it on: `onSessionEnded(handle, reason, removing)`.
- For a marked handle `scheduleAutomaticRecovery` starts nothing when the phone is no longer an active peer. This covers a
  revocation while the link is closing. Without it the present code would fall back to a scan.
- A manual connect that authenticates lifts the suppression that an earlier user disconnect set for that phone: its entry
  in `suppressedPeerIds` and its entry in the reconnect policy (`noteSuccess`). Today nothing lifts it before the host is
  restarted or, for the first one, the page is reloaded, so neither a lost link nor a lost record would be repaired after
  "Disconnect" and "Connect". A disconnect with no later connect stays final.
- The count is per phone: three in a row. It returns to zero when a pull of that phone is answered, with events or with a
  blocked report, and when the user connects by hand or restarts the host. Without it, a phone that breaks every session
  directly after the authentication would be tried without end, because each authentication renews the reconnect
  allowance.
- Every other reason (`app_error`, `authorization`, `revoked`, `removal`, `removal_timeout`, `closed`, `idle`, `dependency` and a
  malformed push or pull answer) keeps today's behaviour.
- The mark is removed with the handle and when the port closes.

### D13: What the device runs changed

The phone ending its session does not drop the Bluetooth link: the computer holds it, and Android's GATT server cannot
close it. Two consequences were measured with a Windows computer and are handled in Chrome.

- A lost acknowledgement is noticed by the phone only. Chrome learns of it from the repeated push, which the phone sends
  for no other reason. Chrome acknowledges the repeat and then ends the session itself, with the engine's
  reply-then-close outcome, and that end counts as a broken sequence under D12.
- The computer releases a link it closed only after about 3 seconds (3.2 s measured). A connect inside that time reuses
  the link, the phone rejects the new hello on its old session, and the connect after it hangs. The first reconnect
  after a broken sequence therefore waits 5 seconds instead of 1.

The branch review found the losses that no repeat reveals: the user refreshes before it, or the phone locks or the
event expires first. The phone then ends its side and Chrome hears nothing. Two ends of a full session therefore count
as a broken sequence too:

- `idle`. A live phone sends a heartbeat every 60 seconds, so 180 seconds of silence mean that it ended its side. The
  repair then takes up to about 5 and a half minutes, which includes the time until Chrome next sends a record. A
  phone that sleeps through its heartbeat timer can also reach this limit. Chrome then reconnects, about every 3
  minutes at most, although nothing was lost; an answered pull clears the count. This is accepted.
- A pull without an answer on a session that has sent an acknowledgement. A session that has acknowledged
  nothing keeps the failed pull, so a phone that answers no pull is not reconnected without end.

This replaces `idle` in the last list of D12.

## Risks / Trade-offs

- [The computer shows a pushed code longer than the phone allows, by the transfer time] → The contract counts from
  arrival. Each retransmission carries the lifetime left at its own encryption, and a repeat never extends it.
- [A push crosses Chrome's removal request in the air] → Chrome keeps its record and reports "no response"; the phone
  has already removed the computer. The user removes the phone locally. The contract allows no other record there.
- [A dead link holds one push for up to 40 seconds per event] → Only that session waits, and at most five events live.
- [The phone sleeps and delays the worker's timer] → The clock counts sleep, so the next wake finds the push due. A
  sleeping phone that keeps the link still receives acknowledgements.
- [`SessionHost.handleStep` is already over the complexity limit] → The application branch moves out, so its score falls.
- [Debug phone: the adb test push is outside the queue] → Accepted; it is synthetic and settles nothing real.

## Migration Plan

None. No stored data changes. An older extension ends the session on a push, as it does today; both apps are developed
together and are not published. Reverting the change restores the earlier behaviour.

## Open Questions

None.
