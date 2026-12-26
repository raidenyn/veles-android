## Context

`SharingGattServer` calls `cancelConnection` in `disconnect` and for a refused client, and `close` in `close()`. Android ignores all three for a
link that the central opened, because the server is not registered as a user ("holder") of that link. The sources, the two probes and the
constraints are in `brainstorm.md`.

Two platform facts shape the design:

- `BluetoothGattServer.connect(device, false)` on an open link registers the server as a holder. When the last holder lets go, Android ends the link.
- Every GATT server is told about every link of the phone, so also about centrals of other apps. An app that serves such a central is usually
  no holder either. If Veles takes and releases a hold there, it cuts the other app's link.

## Goals / Non-Goals

**Goals:**
- Every disconnect that the phone starts reaches a central that uses Veles.
- A central that never uses Veles is never disconnected by Veles.
- The document states what Disable guarantees.
- A test covers the wiring that refreshes the sharing card.

**Non-Goals:**
- No change to when the phone drops a client from its own books, to the setup deadline or to the reconnect behaviour of the computer.
- No early release of the slot that a foreign central takes for up to 5 seconds.
- No automatic start after Bluetooth returns; the restart stays manual.

## Decisions

### D1: Veles use starts with a write to the Veles CCCD

`onDescriptorWriteRequest` is the first callback that only a client of the Veles service causes. Connecting and the MTU exchange are reported to
every server. Any CCCD write counts, also an invalid one: it is addressed to the Veles service.

### D2: Hold once per admitted link

`holdLink(device)` runs on the main looper at the start of the work that handles the CCCD write. It calls `server?.connect(device, false)` when the
address is admitted and not yet in the set `held`. `false` means direct use of the open link; `true` would leave a background request behind. The
result is ignored: without the hold the link works as it does today. A `SecurityException` goes to the existing `guarded` wrapper.
`remove(id)` takes the address out of `held`, so a new link is held again.

### D3: Remember a central that was turned away

`dismissed` holds the addresses of links that the phone gave up without a hold, while the link itself is still up.

| Event | `dismissed` |
| --- | --- |
| refused at the limit in `admitLink` | add |
| `disconnect(id)` for a known device that is not in `held` (read this before `remove(id)`, which clears `held`) | add, after `remove(id)` |
| admitted in `admitLink` | remove |
| disconnected callback, or one with a failed status, in `onConnectionStateChange` | remove, in the binder callback and again in the posted work |
| the central writes the CCCD | remove, then hold and cancel the link |
| `close()` | clear, after the loop over the devices |

The removal in the binder callback keeps an old entry from hitting a new link while the main looper is late. The one in the posted work catches an
entry that a still waiting refusal adds afterwards.

`remove(id)` itself must not touch `dismissed`, and `disconnect(id)` for an unknown device leaves an entry as it is. The reason: a refused central
negotiates the MTU before it writes the CCCD, and `onMtuChanged` then calls `disconnect(id)`, because the transport does not know the address.

The CCCD write is checked in the binder callback, before `postValue`, which ignores clients that are not admitted. Only the call that really removes
the entry posts the hold and the cancel. So one dismissal causes at most one posted action, whatever the central sends. The set must
therefore be a concurrent one; `held` is used on the main looper only. The work queued by `postValue` checks the set once more before it holds the
link, because the setup deadline can drop the central while its write waits in the queue.

A write can also arrive before the looper has admitted or refused its central, or be dropped by the ingress limit. So the callback queues one hold per address ahead of the write itself: it runs after that decision and before the disconnect of the limit, and it ends the link instead when the central was turned away.

### D4: The existing calls stay

`cancelConnection` is still called where it is called today, also for links without a hold. It does nothing there on the tested Android versions,
and a platform that honours it behaves as before.

### D5: No delay before a disconnect

After `cancelConnection` Android waits about 1 s of idle time before it ends the link, so a last record gets out (probe row 7). `close()` of the
server drops what is queued, as before.

## Risks / Trade-offs

- [A central that connects but never writes the CCCD stays linked after Stop] → accepted: the phone cannot tell it from a client of another app. It
  is what happens today, and no Veles service is left on the link. The document says so.
- [One computer uses Veles and another app of the phone over the same link] → the link ends with Veles unless the other app registered its own
  use. Android gives no way to see this. The document says so; the computer can connect again.
- [The link drops before the hold runs] → `connect` then becomes a connection attempt from the phone. The stack gives up after its own time limit,
  and closing the server cancels it. The central usually does not advertise, so nothing connects.
- [A last record is lost by the disconnect that now works] → the probe got it whole on 7 of 7 links; a removal started in Chrome, where the phone
  answers and closes at once, covers the real path.
- [The behaviour comes from the Android stack, not from its documentation] → the hardware run is the proof for the two phones used. The document
  names them and claims no other model.

## Migration Plan

None. The change ships with the next app version; a rollback is a revert.

## Open Questions

None.
