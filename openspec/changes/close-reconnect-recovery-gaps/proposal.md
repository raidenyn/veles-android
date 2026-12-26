## Why

After an ordinary interruption the connector page often stays disconnected and does not say what to do. Four cases were recorded on
real devices: a Connect right after a Disconnect is refused and does not recover, the page does not notice that the computer's Bluetooth is on
again, a phone that restarted sharing must be picked from a list of look-alike entries, and a finished pairing panel hides that list.
Users will meet these cases daily. After this change the page reconnects by itself, or says plainly what the user has to do. (Issue #241.)

## What Changes

**Connect after Disconnect**
- From: the connect goes out at once, over a link that the system still holds, and the phone refuses it.
- To: the connect waits until 5 seconds after the page closed the link to that address.
- Impact: non-breaking; such a connect takes up to 5 seconds longer.

**Bluetooth is turned on again**
- From: the page shows the Bluetooth message until the user acts.
- To: the page checks for the radio and connects the remembered phones again. Phones that the user disconnected stay disconnected.
- Impact: non-breaking.

**The phone has a new address**
- From: the page searches and the user must choose the phone.
- To: the page searches and tries the found phones itself, one at a time, until the known phone authenticates. The user can still choose.
- Impact: non-breaking; a foreign Veles phone nearby can get a short connection. Owner decision of 2026-12-26.

**The search list**
- From: entries of earlier searches stay, and connected phones are listed.
- To: only devices of the current search that are not connected, newest first, with the result of a try.

**A pairing panel that is finished**
- From: it hides the search list, and the row offers only Remove.
- To: Connect on a row closes it when it leads to a search. No search starts by itself behind it; closing it starts the waiting search.

**A search that ends without a result**
- From: the row reads "Searching…" although no scan runs.
- To: the search closes and the row says to choose Connect.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chrome-connector-page`: "Remembered phones reconnect without a user action" and "Search replaces an address that no longer works" change; new requirements for the wait after a
  closed link, the return of Bluetooth and the content of the search list.

## Impact

- Code: `web-extension/src/connector.ts` and `web-extension/src/connector/`. No change to the Native Bridge, the protocol, the Rust core or the Android app, and no new dependency.
- Documents: the RFC gets a dated amendment for the owner's decision; `docs/otp-07-connector.md` and `docs/otp-19-multi-peer.md` get the new behaviour, the limits and the user's step.
- Evidence: a run on a real Windows computer with phones, and on macOS for the changed address.
