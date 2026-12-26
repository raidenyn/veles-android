# Several phones and computers (OTP-19)

One phone can serve several computers, and one computer can serve several phones. This page says
what is kept apart, where the limits are, and how the physical check is run. The behaviour is
specified in `openspec/specs/multi-peer-isolation/`.

## Supported topologies

- One phone with up to eight connected devices.
- One Chrome profile with several paired phones.
- Several Chrome profiles on one computer are best effort, see below.

Coordination between computers over a network is not supported: each computer talks to the phone
over Bluetooth only.

## What is separate for each peer

Each link has its own connection handle, session, traffic keys, record numbers, send queue and
timers, on the phone and on the page. A record of one session fails in another and ends only the
session that got it. Removing a device, or a phone, ends only its own links and codes.

A failure that names a phone stays on that phone's row: a connect, disconnect or send that times
out, a full connection limit, a failed authentication or pull. A failure of the bridge itself, of
the computer's Bluetooth, of a scan or of the first `hello` is shown for the whole page.

## Limits

| Limit | What the user sees |
|---|---|
| A phone holds 8 connections | The Connections screen says that another device was refused. The computer cannot tell this from a phone that does not answer, so its row ends with "A phone connects to at most 8 devices at once." |
| The bridge holds 32 connections | The phone's row says that there is no room for another connection. |
| The bridge runs 2 scans | A third search is refused, and the page says for the whole page that the bridge is busy. |
| The bridge holds 64 requests | The refused action fails where it shows its errors: a connect or a disconnect on the phone's row, a search for the whole page. |
| The page keeps at most 128 sends waiting for all phones together, and 16 for one phone | The send is refused to its caller. |
| Output of the bridge overflows | All links of that computer end and reconnect. |
| An answer arrives after its request timed out | The port closes and the page starts a new host. |
| A foreign Bluetooth device connects to the phone | It takes one of the eight slots for up to 5 seconds. |
| Another Veles phone nearby is tried before the right one | Up to about 25 seconds per phone. Choose the right one in the list, and it is next. |
| A connected phone changed its Bluetooth address | A search for another phone can list it and try it once; the entry says "Did not connect". Its link and codes are not affected. |
| The phone app was stopped (force stop, app update or phone restart) | Opening the app is not enough: sharing runs again after "Start again" on its Desktop Sharing screen. The page connects by itself if it still searches; if not, choose Connect on the row. |
| A finished pairing panel is open | No search starts by itself. Choose Connect on the row, or close the panel. |
| A search ended without the phone | The row says to choose Connect to search again. |
| The connector page is hidden | The check for Bluetooth can be later. Bring the page to the front. |

## Several Chrome profiles

Several Chrome profiles on one Bluetooth adapter are best effort: **use one profile at a time**.
Each profile has its own host process, identity and pairing, so trust and stored codes stay
separate. The phone, however, sees one Bluetooth address for the computer, and the profiles can
disturb each other's connection.

Seen on Windows with two profiles:

- The profile whose host connects first keeps the phone.
- The other profile's connect to that phone fails: the host reports `connect_failed` with the
  stage `access_denied`. Its row says that it could not connect, and another phone in that
  profile stays connected.
- After the first profile disconnects, the other one can connect. Choose Connect on its row: the
  search then tries the found phones itself, and the user can also choose one.
- A code never showed in a profile without its own connection.

macOS with two profiles was not tried.

## Runbook

The check uses debug builds of the app and development builds of the extension from one commit.

1. On the phone, start a trace: `adb shell am broadcast -n
   <package>/me.nagaev.veles.debugprobe.MultiPeerDebugReceiver -a
   me.nagaev.veles.debug.PEER_TRACE_START --es run <name>`.
2. On each connector page, in the DevTools console: `velesDebug.startTrace()`. Then connect, so
   that the handshakes are in both traces, and act. The evaluator refuses a phone trace that starts
   in the middle of a session.
3. Disconnect every healthy link on its page and wait for "Not connected". A heartbeat between the
   two saves would have no counterpart.
4. Save the phone's trace with the action `me.nagaev.veles.debug.PEER_TRACE_SAVE` and read it with
   `adb shell run-as <package> cat files/peer-trace/<name>.json`. Save the page's trace with
   `JSON.stringify(await velesDebug.trace())`.
5. Write a case file and run `python3 -I docs/checks/multi_peer_evidence.py <case.json>`. It exits
   with 0 for `pass`, 1 for `fail` and 2 for unusable input.

Before you store or share a trace, replace each `peer` value of the phone's file, serial numbers and
Bluetooth address suffixes with names such as `peer-1`. A `peer` value is an unsalted hash of a
Bluetooth address, so the address can be found from it.

To get a refusal with fewer than eight real devices, occupy slots with the action
`me.nagaev.veles.debug.OCCUPY_SLOTS --es slots 7`, and set it back to `0` afterwards.

## What a verdict proves

A `pass` shows that each protected record of a page has its counterpart at one phone peer and
nowhere else, that no handle carried the records of two peers, that the links overlapped for the
asked time, and, in a fault case, that the other links went on in both directions.

It does not show what the traces do not hold: record contents, the screen, or the clipboard. Those
are observed separately. Occupied slots are not real links, so a refusal shown with them is not
evidence of eight working connections.
