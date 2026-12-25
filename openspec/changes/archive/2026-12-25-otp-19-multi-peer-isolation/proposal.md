## Why

Veles already keeps links, keys and queues apart for each paired device, but two parts of using several devices do not
work: a full phone refuses a ninth device without telling anyone, and one phone that does not answer can turn into a
failure of the whole connector page and disable the buttons of the other phones. The isolation of protected links was
also never proven on real devices with several peers at once, which OTP-19 (issue #101) requires.

## What Changes

- The Connections screen says when another device was refused because eight are connected.
- The connector page shows a full connection limit on the row of the phone that could not connect, with the next step.
- An unanswered connect or disconnect stays on the row of that phone, and an unanswered send only reconnects that phone. The other phones,
  the search and the pairing stay usable.
- New tests cover several peers: keys, record numbers, queues, revocation, slow and failed peers, capacity, and the source of a code.
- Debug builds can record hashes of protected records at both ends and occupy connection slots; a script compares the
  records. Release builds hold none of it.
- A new document describes the supported topologies, the limits and the best-effort use of several Chrome profiles, and
  holds the runbook. The physical matrix is run and its evidence is stored.

## Capabilities

### New Capabilities

- `multi-peer-isolation`: one phone with several computers and one computer with several phones work independently, with an explicit capacity limit.

### Modified Capabilities

- `chrome-connector-page`: errors about one phone include unanswered requests and a full connection limit, and never disable other phones.
- `connections-screen`: a refused device is explained while eight devices are connected.

## Impact

- Android: `sharing/SharingGattServer.kt`, `SharingState.kt`, `DesktopSharing.kt`, `SharingService.kt`, `connections/`, strings, the debug source set.
- Extension: `connector/port.ts`, `failure-scope.ts`, `phones.ts`, `page-text.ts`, `connector.ts`, `debug/`.
- Documentation and checks: `docs/otp-19-multi-peer.md`, `docs/checks/`, `docs/evidence/otp19-multi-peer/`, one capability page.
- No change of the protocol, the native host, permissions, stored data or dependencies.
