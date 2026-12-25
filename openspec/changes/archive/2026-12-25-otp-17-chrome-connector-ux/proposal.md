## Why

Chrome already receives recent codes from a paired phone, but its connector page is a transport console. Codes are
plain text lines without a source phone, age or copy button. They vanish on a reload. Connections are listed by
their Bluetooth name, a remembered phone must be searched for by hand after every start, and pairing exists only
in a debug panel. This change makes the page usable: codes that show at once and can be copied, phones that
reconnect by themselves, a pairing flow, and errors that say what to do. The later tasks for automatic copy and
several phones build on this page.

## What Changes

**Recent codes**
- From: text lines with code, merchant and amount, in page memory; empty after a reload.
- To: one card per live code with the source phone, code, merchant, amount, age, time left and a Copy button. Live
  codes show at once after a reload or when the page is opened again.
- Reason: the task asks for immediate history, manual copy and distinguishable phones.
- Impact: codes are now also in Chrome's browser-session storage, which is memory only. They still never reach local
  or sync storage and are still at most five. They last at most ten minutes, with one exception that Chrome cannot
  detect: when the system clock is set back while the page is closed, a code can show for up to its remaining
  lifetime after the page opens again.

**Manual copy**
- From: only a test button that copies a fixed synthetic code.
- To: one click copies one live code. The card says whether it worked. A code that expired is not copied.
- Impact: non-breaking. The synthetic test stays in Diagnostics for the automatic-copy task.

**Toolbar badge**
- From: `ON` on the connector tab while a phone is connected.
- To: the number of live codes, visible from every tab, nothing when there are none. It is corrected on time while
  the page is in the background, and cleared at once when the page is closed, frozen or discarded. Stored codes
  are removed on time also when no page is open.
- Impact: new `alarms` permission. Chrome shows no warning for it.

**Phones**
- From: a list of native connections named after the Bluetooth device.
- To: one row per remembered phone with its state, its last result, and Connect, Disconnect, Refresh codes and
  Remove. Phones with the same name are told apart by a short fingerprint.
- Impact: non-breaking.

**Reconnect**
- From: automatic recovery after a lost link only; a saved Bluetooth address that no longer works is tried again
  and again.
- To: remembered phones reconnect when the page opens. When the phone cannot be reached at the saved address,
  the page forgets that address, not the phone, and searches so that the user can choose the phone. A failed
  authentication also leads to a search, but it changes no stored data.
- Impact: non-breaking.

**Pairing**
- From: a panel in development builds. A production build must not offer pairing while Gate B is open.
- To: a guided flow in every build: search, choose the phone, type the six digits, compare the fingerprint. The
  extension must not be published or used before Gate B is accepted.
- Reason: owner decision of 2026-12-24.
- Impact: one requirement of `otp-protected-pull` is renamed and rewritten. The development panel stays as it is.

**Bridge problems and errors**
- From: general guidance texts and one Retry button.
- To: a missing or outdated Native Bridge shows what to install, with a link, and Retry, which keeps the codes and
  the phones. Errors name the phone and the next step, and never contain a code, a pairing code or key material.
- Impact: non-breaking.

**Layout and accessibility**
- The page works at 320 px width, with the keyboard only, with a screen reader, and in forced colours. Updates do
  not steal the focus.

Not part of this change: the automatic-copy setting, desktop notifications, and the pushed delivery of codes.

## Capabilities

### New Capabilities
- `chrome-connector-page`: what the connector page offers for phones, pairing, reconnecting, removal, bridge
  problems, error wording, layout and accessibility.

### Modified Capabilities
- `otp-chrome-history`: live codes survive a reload and the closing of the page in browser-session storage; when
  stored codes are cleared; how the lifetime rule holds for restored codes; code cards, manual copy and the badge are added.
- `otp-protected-pull`: browser-session storage is the one allowed place for event content outside the page; a
  production build of the extension may pair, and Gate B must be accepted before it is published or used.
- `reconnect-authentication`: Chrome may discard a saved Bluetooth address that cannot be reached. A failed
  authentication still changes neither the address nor the last-seen time.
- `gate-b-evidence-matrix`: the freeze and discard evidence names the per-tab badge, which becomes the global code
  count.

## Impact

- **Code:** `web-extension/` only: the connector page and its view model, `src/delivery/`, `src/background/`,
  `src/connector/`, a small addition to `src/pairing/link.ts`, `connector.html`, and the manifest. No change to
  Android, the native host, the Rust core or the protocol.
- **Permissions:** `alarms` is added to the extension manifest.
- **Dependencies:** none.
- **Tests:** new unit and component tests, a new packaged-extension browser test in the existing CI job, updated
  bundle and manifest checks, and runs in Chrome on Windows and macOS with real phones.
- **Docs:** an amendment in the RFC for the pairing decision and for live codes that outlast the page and for the global badge, and the notes that describe the old badge and page.
