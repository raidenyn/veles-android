## Why

A code that reaches Chrome still needs a click: the user has to go to the connector tab and press Copy, then go back to
the payment page. The RFC promises an optional automatic copy that also works while the connector tab is in the
background. All parts it needs exist now: codes arrive by pull and by push, the connector page shows them, and a
hidden clipboard page was proven with a fixed test code. This change connects them, keeps the feature off until the
user turns it on, and makes a failed copy visible.

## What Changes

**Setting**
- From: no setting; a code is copied only by a click.
- To: a section "Automatic copy" on the connector page explains what is copied and when, says whether it is on, and has
  one button to turn it on or off. It is off by default, applies to all phones and survives a browser restart.
- Impact: non-breaking. One new entry in local extension storage; it holds the setting only.

**Automatic copy**
- From: nothing is copied without a click.
- To: while the setting is on, every answered pull copies its newest code, also when the same answer comes again, and
  every newly pushed code is copied. It works while the connector tab is in the background.
- Impact: non-breaking. Turning the setting off stops all of it, also a copy that is still waiting.

**Clipboard helper**
- From: it accepts six digits only, for the diagnostic test.
- To: it accepts every code that the protocol allows, and the service worker checks the setting directly before each
  automatic copy. It still gets one code for one request and is closed afterwards.
- Impact: the code of an automatic copy passes through a message inside the extension, which the rules did not allow until now.

**Feedback**
- To: the page says whether the last automatic copy worked and from which phone, never with the code. After a failure
  the tab title says so too. A failure ends no connection and changes no stored code.

Not part of this change: rules per bank or phone, clipboard history, clearing the clipboard, desktop notifications.

## Capabilities

### New Capabilities
- `otp-automatic-copy`: when Chrome copies a received code by itself, how the user controls it, and how a result is shown.

### Modified Capabilities
- `otp-chrome-history`: the manual-copy rule allows the automatic copy as the one exception to "only after a click".
- `otp-protected-pull`: the code of an automatic copy may pass through the extension's own messages to the clipboard helper.

## Impact

- **Code:** `web-extension/` only: `src/background/` (clipboard, services), `src/offscreen.ts`, `src/delivery/`,
  `src/connector.ts`, `src/connector/` (view model, page view, announcer), and `connector.html`. No change to Android,
  the native host, the Rust core or the protocol.
- **Permissions and dependencies:** none added.
- **Tests:** new unit and component tests, automatic copy in the packaged-extension browser script, and timed runs in
  Chrome on Windows and macOS with a real phone.
- **Docs:** the connector and clipboard notes; a site page for the new capability.
