## Context

The phone is the GATT server and admits at most eight links (OTP2-GAT-004). Each link has its own generation, session,
keys, record numbers and queue. The connector page owns one native port; the host opens up to 32 links. Both sides
route by a handle that lives only in the process. Revocation and push are separate for each peer
(`openspec/specs/peer-revocation/spec.md`, `openspec/specs/otp-protected-push/spec.md`).

Three gaps are left. `SharingGattServer.admitLink` cancels the ninth link silently. In the extension,
`NativeConnectorPort.failPending` reports every timeout to the page as well as to the caller, `connectFailureScope` puts
`timeout` and `cap_exceeded` on the bridge, and `ConnectorApp.runDisconnect` makes its failure page-wide. Finally, no
tool compares protected records at both ends.

## Goals / Non-Goals

**Goals:**
- A refusal for capacity is visible on the phone, and on the page where the page can know it.
- A failure of one phone stays on its row.
- Tests and physical evidence show that no record, key, number, queue, handle or revocation crosses peers.

**Non-Goals:**
- Guaranteed support of several Chrome profiles on one adapter, and coordination over a network.
- A change of the protocol, the native host or its limits. Gate B and its matrix stay the owner's.

## Decisions

### D1 The phone shows a refusal
`SharingGattServer` gets a last constructor parameter `onRefused: (Boolean) -> Unit = {}`. It is called on the main
looper: `true` when `admitLink` refuses a link, `false` when an admitted link is removed and when the server closes.
`SharingState.deviceRefused` holds the value, `DesktopSharing.deviceRefused` exposes it, and `ConnectionsState` gets
`deviceRefused`. The screen shows this text under the sharing status, in a polite live region:
"8 devices are connected, the most that Veles supports. Another device was refused. Disconnect one to connect it."
The eight links are not touched. No address or name is shown or logged.

### D2 Connector capacity belongs to the phone's row
`FailureScope` gets `capacity`; `connectFailureScope` returns it for the code `cap_exceeded`, whether the host or the
page itself refused. `noteOutcome` puts it on the row. The text is: "There is no room for another connection. Disconnect
a phone, then connect `<name>` again." It drops no address. When all three attempts of an automatic cycle are used and
the last failure is `capacity`, no search starts. The texts for "did not answer" and "could not connect" end with
"A phone connects to at most 8 devices at once.", because a full phone looks like that from the computer.

### D3 A failure of one phone stays on its row
- **Port:** `handleTimeout` answers the caller of a `connect`, `disconnect` or `send` and does not emit a page failure. All
  other failures of the port are reported as today.
- **Connect:** `connectFailureScope` returns `phone` for `timeout`. The saved address stays.
- **Disconnect:** `runDisconnect` for a known phone writes a failure to its row with the new scope `link`:
  "`<name>` did not confirm the disconnect. Disconnect it again." When the link is gone, as after `unknown_handle`, there
  is nothing to report. A handle without a known phone keeps the page-wide failure. Success no longer sets
  `failure = null` and `phase = 'ready'`. The note ends when the handle leaves the snapshot or the port ends.
- **Send:** no change beyond the port. The host drops a link whose send had no answer for 30 seconds and reports its end;
  `recoverLost` then starts the reconnect of that phone, which its row shows. Until the report arrives, the row says
  "Connected without codes. Disconnect and connect again to get codes." and offers Disconnect. The page posts no
  disconnect of its own, because the link would then count as closed by this side and would not be reconnected. An unanswered pull keeps its own
  10-second rule without a reconnect (`openspec/specs/otp-protected-pull/spec.md`).
- `PhoneStates.fail` keeps `inARow` unchanged for `capacity` and `link`, since the Windows hint counts failed connects.
- The next successful connect of the phone clears any note, as today.

### D4 Tests with several peers
- **Android, `SharingGattServerTest`:** eight subscribed clients exchange records while the ninth is refused; a slot is
  used again; a client whose notifications never complete does not hold back another.
- **Android, new `MultiPeerIsolationTest`** on `SessionHost` with real engines: two computers have their own keys and
  record numbers; a record of one fails at the other and ends only the session that got it; a refused send and a
  closed peer end only their own session.
- **Extension, new `test/connector/multi-phone.test.ts`** on the real `ConnectorApp`: unanswered connect, disconnect
  and send; capacity; a record of phone A on the handle of phone B; loss and removal of one phone; two phones with one name.
- Fake clocks only.

### D5 Evidence tools, only in debug and development builds
- **Phone:** `MultiPeerDebugReceiver` (`android.permission.DUMP`, like `DeliveryDebugReceiver`) with the actions
  `me.nagaev.veles.debug.PEER_TRACE_START` (extra `run`, `[a-z0-9-]{1,40}`), `PEER_TRACE_SAVE` and `OCCUPY_SLOTS`
  (extra `slots`, 0 to 8). Start sets a new `SyntheticTransportFixture.telemetry`. Save writes
  `TransportTelemetryJson.finalOutput(...)` to `files/peer-trace/<run>.json` in the app's private folder, where `run-as`
  reads it, and ends the recording. `SyntheticTransportFixture.occupiedSlots` is read in `admitLink` behind
  `BuildConfig.DEBUG`: a link is refused when admitted links plus occupied slots reach eight.
- **Page:** `velesDebug.startTrace()` and `velesDebug.trace()`. The recorder observes `controller.onRecord` and wraps
  `controller.send`; it stores at most 4096 entries `{ at, direction: 'in' | 'out', handle, bytes, sha256 }` plus
  `truncated`. `trace()` adds for each handle the label of its phone. No record bytes, installation id or address.
- **Evaluator:** `docs/checks/multi_peer_evidence.py`, standard library only. Input: a case file that names the phone
  files, the page files, the expected number of links, the minimum overlap and, for a fault case, the disturbed link and
  the time window. It fails on: a truncated trace; a page record without its twin at a phone; a hash at two phone peers
  or on two handles; a handle whose records belong to two phone peers; a phone peer used by two pages; an overlap below
  the minimum; and, in the fault window, a healthy link without a record in each direction or with a disconnect.
  An accepted phone record without a twin on the page fails too, and so does a handle whose label on the page is not the
  label of the phone that its records belong to. A handle without a label never had an open session: it is listed, and it
  fails unless it belongs to the disturbed link. On the disturbed link a missing twin, on either side, is counted and does
  not fail: a killed app loses the end of its trace. A crossing fails there as well.
  The verdict lists for each link the notification API codes and callback codes that are not zero and the callbacks that
  never came. They do not fail a case by themselves; the adjudication classifies them.
- **End of a recording:** every healthy link is disconnected on its page first, then both ends save. Otherwise a
  heartbeat between the two saves has no twin.
- Overlap is measured on one clock: the phone's elapsed time for one phone with two computers, the page's time for one
  page with two phones. The window of a fault case is given on that same clock.

### D6 Documentation
`docs/otp-19-multi-peer.md` states the topologies, what is separate, each limit with its effect, the best-effort rule
for several profiles, and the runbook. For profiles: each profile has its own host process, identity and pairing, but
the phone sees one Bluetooth address for the computer and holds one link for it, so the profiles can disturb each
other's connection; trust and stored codes stay separate; use one profile at a time. The text is corrected to what the
run shows. `docs/otp-07-connector.md` points to it.

### D7 Physical matrix
Phones NE2215 and OnePlus 6T with the fixture package, Chrome on Windows and on macOS with development builds of one
commit. Topology A is one phone with both computers; topology B is one computer with both phones, on Windows and on
macOS. Every row runs twice. Evidence goes to `docs/evidence/otp19-multi-peer/<commit>/` with `manifest.json`, raw captures,
`SHA256SUMS`, and `adjudication.md` by an agent that did not run the cases. Failed setups are kept. The whole-branch
review comes before the runs; a later change to connection code repeats the affected rows.

## Risks / Trade-offs

- A page without page-wide timeouts could hide a dead bridge → a closed port and a `hello` or scan timeout stay
  page-wide, and each phone's row shows its own failure.
- The notice on the phone can come from a foreign Bluetooth device → the text says "another device", not "computer".
- Occupied slots are not real links → the evidence names them, and the document does not claim eight real links.
- The trace adds work for each record in debug builds → it is off until started, and bounded.
- A debug tool in a release → both release guards cover it, and the new strings are added where no present entry matches.
