## Why

Paired computers will soon ask the phone for recent OTPs, but Android has nowhere safe to hold them: a matched OTP goes straight to the local notification and is gone. OTP-14 (pull) and OTP-15 (push) need one place that decides which OTPs exist, how long they live and whether the phone's current state allows sending them. Building it first, without any transfer, lets the privacy limits (five events, ten minutes, memory only) be proven on their own. Gate B is still open; the owner waived it for this change only (2026-12-23), and it still blocks OTP-14.

## What Changes

- Matched OTPs are also offered to a new desktop delivery coordinator, after the existing local handling.
- While Desktop Sharing is enabled, the phone keeps at most five OTP events for at most ten minutes, in
  memory only, each with a stable random event id. Disabling sharing, process death and reboot clear them.
- A delivery policy (`Unlocked only` by default, `Display on`, `Always`) is stored with the settings and
  evaluated against the live phone state each time a transfer asks for events.
- A blocked request reports the policy and phone state; the events stay and can be delivered later.
- Desktop failures are contained, so the local notification, auto-copy and cancellation do not change.
- Debug builds gain a shell-only status and policy command that shows no OTP content.
- The RFC records the owner's Gate B waiver for OTP-13.

Not included: Bluetooth encoding, pull and push handling, Chrome display, durable storage, and the policy
selection screen (OTP-14 to OTP-17).

## Capabilities

### New Capabilities
- `otp-delivery-buffer`: which matched OTPs become desktop events, their identity, limits, expiry and lifecycle, and their isolation from local behaviour, logs and storage.
- `otp-delivery-policy`: the three delivery policies, their persistence and default, and the check immediately before every transfer.

### Modified Capabilities

None.

## Impact

- New package `android/app/src/main/java/me/nagaev/veles/delivery/`.
- Changed: `otp/NotificationListener.kt`, `otp/NotificationListenerEntryPoint.kt`,
  `sharing/SharingState.kt`, `settings/SettingsRepository.kt`, `proto/settings.proto` (additive field),
  `VelesApplication.kt`.
- `android/app/proguard-rules.pro` keeps generated settings fields. This also repairs the existing auto-copy
  setting in release builds, where R8 renames fields that protobuf looks up by name.
- Debug only: one receiver in `debugprobe/` and its manifest entry.
- Docs: `docs/android.md`, the RFC amendment, and, after the archive, two capability pages with their
  `docs.json` entries.
- No new dependency, permission or protocol change. No release UI change.
