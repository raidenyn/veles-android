## Why

When the native host is killed on Windows while a connect is in flight, both paired phones refuse the page's new session, because Windows still holds the old links and the phones see the new hello in their old sessions. The refusal uses the last of three automatic attempts. A phone can then stay away until the user clicks, and the page gives the wrong advice to remove it and pair again. The device case `close-host-killed` fails on Windows for this reason (issue #268).

## What Changes

- **The first refusal of a phone in an automatic reconnect**
  - From: it uses up one of the three attempts, and the row says that the phone could not be verified and may have to be removed and paired again.
  - To: once per phone and port of the Native Bridge, it counts as the end of an old link. The row keeps "Reconnecting…", and the phone gets three new attempts, the first after 5 seconds.
  - Reason: the refusal closes the old link, so the next connect gets a new session.
  - Impact: non-breaking. A phone that really no longer trusts the computer gets one more connect and its advice some seconds later.
- The device case `close-host-killed` counts as working on Windows again.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chrome-connector-page`: automatic reconnecting treats a phone's first refusal as an old link, and the row shows no failure for it.
- `protected-record-session`: the phone's first rejection in a recovery renews the attempts once instead of consuming one.
- `reconnect-authentication`: the client shows the generic failure state only at the second rejection of an automatic recovery.

## Impact

- `web-extension/src/connector/reconnect.ts`, `phones.ts`, `sessions.ts`, `phone-connects.ts` and `web-extension/src/connector.ts`.
- Tests in `web-extension/test/connector/` and the tables in `web-extension/test/device-matrix/`.
- `docs/otp-07-connector.md` and `docs/evidence/device-runs/`.
- No new dependency, no change of the message format, the native host or the Android app.
