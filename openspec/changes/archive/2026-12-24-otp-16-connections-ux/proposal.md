## Why

Android users cannot manage desktop sharing. The Home card only starts and stops the Bluetooth transport, and
pairing a computer, seeing which devices are trusted and removing one exist only on a debug screen that release
builds do not contain. The protocol, trust, revocation and delivery-policy work is done (OTP-06, 10, 11, 13), so
the missing part is the product UI: users need to understand, turn on, pair, watch, configure and revoke sharing
without exposing sensitive data. This is RFC task OTP-16 (issue #98).

## What Changes

- The Home card becomes "Desktop Sharing": it shows the state and opens a new Connections screen. The bottom bar
  keeps its three items.
- New Connections screen: sharing switch and, separately, the actual service state with a fitting action; Pair
  device with a six-digit code and countdown; connected and other paired devices with details and confirmed
  removal; the three delivery policies; a confirmed reset when trust cannot be read.
- Paired devices can be listed and removed while sharing is off.
- The foreground notification opens the Connections screen and shows how many devices are connected.
- **Pairing in release builds**
  - From: release builds can never open a pairing window.
  - To: a release build opens one only from the Connections screen.
  - Reason: OTP-16 is the final pairing UI that the debug controls stood in for.
  - Impact: non-breaking; the debug screen stays debug-only.
- **Sharing card copy**
  - From: transport wording ("Enable transport", "does not share OTPs yet") and buttons on the card.
  - To: Desktop Sharing wording; the controls move to the Connections screen.
  - Impact: non-breaking, text only.
- A stale "Bluetooth is off" or "permission missing" state is checked again when the screen returns to the front.

Out of scope: sending OTPs (OTP-14, OTP-15), the Chrome UI (OTP-17), capacity messages (OTP-19), user
documentation (OTP-22), and any change to the sensitive-notification companion association.

## Capabilities

### New Capabilities
- `connections-screen`: what the Connections screen shows and does for enablement, pairing, devices, policy,
  trust errors and the notification that leads to it.

### Modified Capabilities
- `sharing-card-copy`: new wording, no controls on the card, and a line for unreadable trust.
- `ble-sharing-availability`: blocked states are checked again while a sharing screen is visible.
- `pairing-debug-harness`: release builds may open a window through the Connections screen only, and the code
  readout rule covers that screen.

## Impact

- `android/app`: new package `connections/`; `sharing/` (facade, runtime, service wiring, notification, card);
  `pairing/PairingWindow` (countdown and end reason); `permissions/` (navigation, activity intent); strings;
  test tags; the boundary test's reviewed list.
- No new dependency, permission, protocol change, or stored data.
- Docs: `docs/android.md`, `docs/otp-06-transport.md`, `docs/otp-11-debug-controls.md`,
  `docs/otp-12-gate-b-runbook.md`, a wrapper page and its `docs.json` entry, run evidence.
