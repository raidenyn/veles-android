## Context

`web-extension/src/connector.ts` holds `ConnectorApp` (native port, sessions, recovery, pairing entry points), the
DOM view and the production bootstrap. `src/connector/view-model.ts` turns state into text rows.
`src/delivery/history.ts` keeps at most five live events in page memory. The service worker
(`src/background/services.ts`, `lifecycle.ts`) gives each connector document a token and owns the badge.

The parts this change needs exist already: `peerSummaries()`, `revokePeer()`, `removePeer()`, `resetTrust()`,
`startPairing()`, `cancelPairing()`, `ReconnectPolicy` with a bounded cycle per key, and `forgetHint()` in the trust
repository. What is missing is a page that uses them, a place for codes that outlasts the document, and a worker
that keeps the count right. Decisions of the owner, checked assumptions and constraints are in `brainstorm.md`.

Two facts of the current code shape the design:

- The host reports many failures to reach a phone as `fatal` (`device_lookup`, `gatt_connect`), and
  `ConnectorApp.canRunBleAction()` refuses a search while the page-wide failure is fatal. A phone that is away would
  therefore block the search that has to follow.
- Android's advertisement carries no name, so on Windows a found phone is listed as `BLE device ..1a2b`. A found
  device cannot be matched to a remembered phone by its label.

## Goals / Non-Goals

**Goals:**
- Codes show at once from browser-session storage, and leave it on time with or without a page.
- One owner for each piece of state, so that page and worker cannot undo each other's changes.
- Every remembered phone has its own state, failure and actions; one phone's failure never blocks another.
- Pairing, removal, reset and bridge repair without the debug panel.
- New logic in small modules that tests can drive with an injected clock and without a browser.

**Non-Goals:**
- Automatic copy, desktop notifications, pushed events. The offscreen copy path and its synthetic test stay.
- Changes to the protocol, the native host, Android or the debug panel.
- Matching a found device to a phone without a user choice.

## Decisions

### D1. Session storage: one key, one format, two users

`src/delivery/history-store.ts` is the only module that knows the stored format. The page and the worker import it.

- Key `veles.history.v1` in `chrome.storage.session`. Value:
  `{ version: 1, highestWall: number, entries: [{ event, wallExpiry: number }] }`, where `event` is an
  `OtpEventRecord` whose two `bigint` fields are decimal strings. An empty history is stored as no key at all.
- `parseHistory(value)` checks everything: exact fields, types, the field bounds of `src/delivery/records.ts`, at
  most five entries, unique phone and event ids, and `wallExpiry - highestWall <= 600 000`. Anything else is
  treated as no history and the key is removed.
- `sweep(stored, wall)` returns the live part, the count and the earliest expiry. When `wall` is more than
  2 000 ms below `highestWall`, nothing is live, because the time that passed is unknown.
- Every read-change-write runs under the Web Lock `veles.history.v1`.

**Page (`src/delivery/history-mirror.ts`).** `HistoryMirror` connects `OtpHistory` to the store.

- `load(phones)` reads the store, asks the phone directory (D3) for the ids of the phones in state `active` or
  `active_activation_pending` (the active family), and calls `history.restore(stored, mark, ids)`. `mark` is taken before the first await. `restore` does nothing after a
  `clear()`, and skips a phone that was removed since the mark. It keeps the earlier expiry when a pull delivered
  the same event first, and applies the limit of five.
- Restored lifetime: `remaining = wallExpiry - max(wall, highestWall)`. The entry expires at `monotonic + remaining`
  and at `wallExpiry`, whichever comes first, as every other entry does.
- Before `load` has ended the mirror writes nothing. Then it writes once, so that a clear during the load also
  reaches the store. After that each change of the history schedules one write; changes during a write are joined
  into the next one.
- After each write the page sends `veles.history.changed` with its token. A storage call that fails is followed by one
  attempt to remove the key. A lock request that ends with `AbortError` because the worker took the lock is not a
  failure: the storage call was issued before. The mirror then reads nothing and removes nothing.
- `stop()` ends the mirror without touching the store; nothing is written or removed after it. The page calls it first in its end-of-page handler, before
  the port closes and before `app.dispose()`, so ending the page never empties the store.
- When the trust store cannot be read, the existing fail-closed path clears the history, and with it the store.

**Alternative:** the worker as the only writer. Rejected in `brainstorm.md`: codes would travel in messages.

### D2. Worker: sweep, count, alarm

`src/background/history-badge.ts`, class `HistoryBadge`, serializes its work in one queue.

- **An epoch in memory guards the badge.** `ended()` advances it synchronously, before its first await. Every other
  operation notes the epoch at its start and compares it in the same task in which it calls `setBadgeText`. When it
  moved, the operation does not set the badge and starts over from its first check.
- **`changed(tabId, admit)`** on `veles.history.changed`: ask `admit()` (the token check of `LifecycleCoordinator`,
  which refuses synchronously from the moment a generation is revoked). Refused: stop, and forget `tabId` as badge
  owner if it is recorded. Accepted: record `tabId` as badge owner (session storage key
  `veles.history.badge-owner`), sweep, set the alarm, show the count.
- **`expired()`** on the alarm `veles.history.expiry`: sweep, set the next alarm, and show the count when a badge
  owner is recorded. It reads the owner only after every running `ended()` has finished.
- **`ended(tabId)`** when a generation ends: advance the epoch; then, outside the queue, read the recorded owner. Only
  when it is `tabId`, clear badge and title and forget it; the end of any other tab changes nothing. Stored codes stay until they expire. A `changed` that was
  recording the same tab at that moment starts over, is refused and forgets it.
- The alarm is set to the earliest expiry, but at least 30 s ahead, which is Chrome's minimum. No live code: no
  alarm.
- The badge is global (no `tabId`). The text is the count, empty for zero. The action title is `Veles OTP`, or
  `Veles OTP: 2 recent codes`.
- **A frozen page can hold the lock.** The page holds it only around one storage call, but a freeze can hit that
  moment. The worker waits 2 s for the lock and then takes it with `steal: true`. The page's storage call was
  already issued, so nothing is lost.

`LifecycleCoordinator` stays the only authority on generations. Its `badge` callback becomes `ended(tabId)`, called
where it cleared the tab badge until now (activation, invalidation, end). `status()` and the message
`veles.lifecycle.status` are removed with the `ON` badge. `alarms` is added to the manifest permissions.

"On time" means: at expiry while the page is visible, and within 35 seconds when it is hidden or gone (30 s alarm
minimum, worker start, 2 s for the lock). A stored code
that expired is never shown, because `load` sweeps first.

**Alternative:** no lock, page writes while alive and worker otherwise. Rejected: at the hand-over a worker write
could bring back a code that the new page had just cleared.

### D3. Phones: one directory, one row builder

- `src/connector/phone-directory.ts`: `PhoneDirectory` caches `peerSummaries()`. `refresh()` joins concurrent calls
  into one following read. It runs at start, after a session opened or closed, and after pairing, removal and reset.
  It is never polled, because each read writes the trust store.
- `src/connector/phones.ts`: a pure function builds `PhoneRow[]` from the directory, the snapshot, the peer of each
  connection, the reconnect state per phone, pull state, running operations and the last failure per phone.
- States: `connected`, `connecting`, `reconnecting`, `searching`, `not_connected`, `unfinished` (a `pending` record;
  Connect, which searches and then runs the existing activation recovery with the explicit id, and Remove) and `limited` (authenticated, but not a full session; "Disconnect and connect again to get codes").
- Two rows with the same name both show the short fingerprint (`3D9F 07B2 C41A`, the first six bytes, the format
  the phone shows). The details of every row show it too.
- A native connection without a known phone (a pairing link, an ambiguous connect) has no row. Diagnostics list it.

Code cards take the phone's name from the same directory by `phoneInstallationId`.

### D4. Connecting

**Failure scope.** `src/connector/failure-scope.ts` sorts a failed connect:

| Scope | Condition | Effect |
|---|---|---|
| address | `connect_failed` at `device_lookup`, `unreachable`, `device_not_connected`, `gatt_connect`, `setup_timeout`; `invalid_request` at `unsupported_target` (an address the host cannot read) | phone failure; the saved address may be dropped |
| occupied | `busy` at `already_connected`: the host still opens or releases a link to this phone | wait 1 s and try again, at most five times; then scope phone |
| bluetooth | `connect_failed` or `scan_failed` at `radio_off`, `radio_disabled`, `radio_unknown`, `no_adapter`, `adapter_unavailable`, `le_unsupported`, `unsupported`, `access_denied`, `access_denied_user`, `access_denied_system`, `consent_required`, `disabled_by_user`, `disabled_by_policy`, `permission_pending` | page-wide failure |
| phone | any other `connect_failed` (also `resource_in_use`); `unknown_handle` of a found device; `authentication_failed`; `pull_failed` | phone failure; the address stays |
| bridge | everything else (timeout, other `busy`, limits, port, protocol) | page-wide failure, as today |

Five waits of 1 s cover the 4 s that the macOS host may need to see a link released, for example directly after
pairing or after Disconnect.

A phone failure is kept per phone and shown on its row. One caused by a user action is also shown in the banner with
the phone's name. The failures in a row are counted per phone; on Windows the third adds the hint about an old
Bluetooth pairing, and a successful authentication resets the count. A phone failure never sets `phase` or the page-wide failure, so search and other phones keep working.

**One connect per phone.** `src/connector/phone-connects.ts` keeps the connect in flight for each phone id, for
automatic and user connects alike. A second request for the same phone joins it and gets its result. The native
connect cannot be cancelled, so ending a reconnect cycle only stops further attempts.

**Which phones.** The hint source reads `repository.peers()` and returns the active family with a saved address, not
only state `active`: a phone whose activation is not yet mirrored can reconnect too.

**Automatic.** Whenever the host becomes ready, `connectRemembered()` starts one `peer:<id>` cycle, after
`RELEASE_DELAY_MS`, for each of these phones that is not connected and not held back. A phone is held back in this page after the
user disconnected it and after its pull failed (`otp-protected-pull` forbids an automatic reconnect then). A user
action on its row, a successful connect that the user started and a completed pairing lift that. `ReconnectPolicy.schedule` gets an optional first delay. A successful authentication
ends the phone's cycle, whoever started the connect.

**Old links.** A reload, a host restart and a finished pairing leave a link up for a few seconds, and a `hello` on it
is rejected. The remembered connects and the first connect after a pairing wait `RELEASE_DELAY_MS`. A Connect of
the user during that wait of a new host leaves the waiting cycle to run: it retries, and the first connect of a new
macOS host can fail at once.

**The `host` cycle** now only reopens the host; it no longer connects or scans itself, so one path connects
remembered phones. `hello` alone does not renew its allowance of three attempts: a host that dies while it connects
would otherwise be restarted forever. `ReconnectPolicy` gets the attempt result `unproven`: no timer runs, the
attempts stay counted, and the next loss of the port continues the count. The app renews the allowance when a phone
authenticates, when a scan that the user asked for starts, or when the port has stayed open for 60 s after `hello`. Peer cycles are dropped
with their port, as today, and stay bounded by the host allowance.

**Radio off on Windows.** The Windows host checks the radio only before a scan, so a connect with the radio off
fails at an address stage. An address is therefore marked first and dropped with `forgetHint()` once a scan is
running; a failed scan keeps it.

**Exhausted cycles.** `ReconnectPolicy` reports an exhausted peer cycle through a new callback. The saved address is
dropped with `forgetHint()` only when all three attempts failed with scope address. In every case the row says that
the phone did not answer, and the search for it starts, unless a search or pairing is already running or Bluetooth
is unavailable. In that case the row says to choose Connect. A remembered phone without a saved address that is not
held back gets the same treatment when the host becomes ready, as the RFC section "Later use" asks: its search
starts, or its row says to choose Connect.

**By the user.** Connect on a row stops a running cycle and tries the saved address once, or joins the connect in
flight. On a phone or address failure it searches for that phone; only an address failure drops the address.
Without a saved address it searches at once.

**Search target.** The app holds `searchTarget: { kind: 'phone', peerId } | { kind: 'pair' } | null`. Choosing a
found device connects it as the target phone, with its explicit id. A running scan is reused when the target
changes. A successful connect or closing the search clears the target and stops the scan. The actions `search` and
`connect` without a target keep working as today.

When authentication fails for a chosen device, the text says that this was not the wanted phone or that it no longer
trusts this computer, and the search stays open.

### D5. Pairing flow

`src/connector/pairing-flow.ts` holds the steps `closed → choose → code → running → paired | failed` and no secrets.

- Opening sets the search target `pair` and starts a scan. Choosing a device leads to the code step.
- The code goes from the input to `submitPairingCode(code)` and from there to `startPairing()`. It is not part of a
  `ConnectorAction`, the view model, a log or an error. The input is cleared on submit, on cancel and at the end.
  Anything but six digits is refused on the page before a connect.
- `PairingLink` gets `completedPeerId()`: the remembered peer id when the activation completed, also after the link
  stopped. `boundPeerId()` keeps its meaning. The app reads it when the link ends.
- Success shows the phone's name and the fingerprint, with the request to compare it with the phone, and connects
  with the same device; the host may still be releasing the pairing link, which scope occupied covers. When that
  connect fails, the phone's row offers Connect. Pairing is still successful.
- Failure has one text for a wrong code, a timeout, a lost link and a phone that is already listed: check that the
  phone shows a code, remove the phone from the list if it is already there, and try again. The reason is not told
  apart, because the protocol gives a generic rejection.
- Cancel, closing the page and a lost port keep their current effects on the pending record.

### D6. Removal and reset

- Remove opens a native `<dialog>`. After the confirmation: with a full session, `removePeer()` first; if its result
  is not `removed`, or without a session, `revokePeer()`. The local record is gone in every case. If the phone did
  not confirm, a page notice says that the phone may still list this computer and should remove it there.
- Before anything else, removal ends the phone's reconnect cycle, holds the phone back, forgets its last failure and
  closes a search for it. An attempt or an exhausted cycle that ends later finds the phone gone and does nothing;
  it does not call `forgetHint()` or open a search. A reset does the same for all phones and closes a pairing.
- While it runs, the row's actions are off. `revokePeer()` that throws leads to the fail-closed state.
- Reset appears only while the trust status is `re-pair-required`, also with a dialog that says that every phone must
  be paired again and must remove this computer.
- The existing fail-closed text stays and does not say that anything is erased automatically.

### D7. Codes, copy and time

- `OtpHistory.live()` returns events with their remaining milliseconds. Cards show name, code, merchant, amount, age
  (`600 s - remaining`: "just now", "3 min ago") and time left ("7 min left", "less than a minute left"). Empty
  merchant or currency is left out. While codes are live the app renders every 10 s on an injected timer.
- Copy: the action carries the event key. The app looks up the live event and calls an injected
  `copyText(text)`, by default `navigator.clipboard.writeText`, in the same task as the click. No live event: the
  card is gone and the notice says that the code expired. Result texts are "Copied" and "Could not copy. Select the
  code and copy it yourself." and leave after 5 s. They never contain the code.
- A clear follows a closed port only when that port had answered `hello`. A missing host therefore clears nothing,
  and Retry after an installation keeps codes and phones.

### D8. Page structure, updates and accessibility

- `DocumentConnectorView` moves to `src/connector/page-view.ts`; `connector.ts` re-exports it.
  `src/connector/keyed-list.ts` updates lists by key: existing nodes stay and only changed text is written, so focus
  and a text selection survive an update.
- Order: status and bridge guidance, recent codes, phones with **Pair a phone**, the search and pairing panel (only
  while in use), bridge controls, diagnostics. A guidance about a missing or outdated bridge has a link to
  `https://github.com/raidenyn/veles-android/releases` (new tab, `rel="noopener noreferrer"`). The text names the
  Windows or macOS package by the browser's platform; on any other system it says that Windows or macOS is needed.
- Lists are not live regions. One polite status line says "1 new code from Pixel 8" and never reads the code. Errors
  use the existing alert banner.
- When a row with the focus disappears, the focus moves to the heading of its section. A panel that a user action
  opens takes the focus; one that opens by itself is announced in the status line and leaves the focus. Closing it moves the focus back to the button that opened it.
- One column at 320 px without sideways scrolling, targets of at least 44 px, visible focus, forced colours, and
  names for buttons that include the phone. Text contrast is computed in a unit test from the colour variables.
- New production texts avoid every string that `test/bundle.test.ts` forbids.

### D9. Tests

Unit and component tests use the injected clock and a shared fake DOM (`test/connector/fake-dom.ts`). A new script
`scripts/test-history-browser.mjs` runs in `npm run test:browser`, which CI already calls. It loads the built
extension in Chromium, seeds a trusted phone and stored codes, and checks: codes before any host answer, badge
count, copy into the real clipboard, removal at expiry with the page closed, no code in local or sync storage,
320 px layout. Physical runs in Chrome on Windows and macOS with real phones close the task.

## Risks / Trade-offs

- [Codes stay in browser memory for up to ten minutes after the page is closed] → session storage is memory only and
  closed to content scripts; the worker removes expired codes; revoke, reset and trust failure clear them.
- [The system clock is set back while no page is open] → a drop below the last seen value by more than 2 s discards
  everything; a smaller or unseen step can show a code for longer, up to its remaining lifetime. Accepted.
- [An alarm is late by up to 35 s] → the page and the restore check the expiry themselves; only the badge can lag.
- [Dropping an address after a passing radio problem costs a search] → only stages that mean "this phone did not
  answer here" count, and a new address is saved at the next authentication.
- [Existing tests fix the behaviour that the host cycle connects or scans] → they are changed to the new single path;
  the bound of three attempts keeps its tests.
- [Production builds can pair while Gate B is open] → owner decision; the rule that Gate B precedes publishing stays
  in the spec, and no release step is added here.

## Migration Plan

Nothing stored changes its format: trust records stay as they are, and session storage starts empty. Installing the
new version adds a permission without a prompt. Rolling back removes the key with the browser session.

## Open Questions

None.
