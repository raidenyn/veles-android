## Why

When two paired phones are lost and only one comes back with a new address, the page does not connect to it. It tries the found device for the other lost phone, that try fails, and the device is not tried again in this search, which can last 300 s. The user has to click, although the phone is near and shares. The device case `other-fails` fails for this reason on Windows and macOS (issue #267).

## What Changes

- **Which phones a found device is tried for**
  - From: only the phone that the search is for, each device once per search.
  - To: the phone that the search is for, and then each phone that waits for its search; each device once per search for each of them.
  - Reason: the found device can be the other lost phone.
  - Impact: non-breaking. The search, its panel and its messages stay those of the searched phone.
- A phone that starts to wait during a search is tried at once with the devices already found.
- A device that the user chooses while it is tried for a waiting phone is next, and the choice is dropped when that phone connected through the device.
- The replay of the recorded device case `other-fails` shows the return of the second phone, and the case counts as automated.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chrome-connector-page`: a search also tries the found devices for the phones that wait; the list speaks about the searched phone.
- `device-case-coverage`: a replay test can name the recorded request whose answer an unrecorded request gets.

## Impact

- `web-extension/src/connector/search-trials.ts`, `search-devices.ts` and `web-extension/src/connector.ts`.
- Tests in `web-extension/test/connector/` and the table in `web-extension/test/device-matrix/`.
- `docs/otp-07-connector.md` and `docs/device-runs.md`.
- No new dependency, no change of the message format, the native host or the Android app.
