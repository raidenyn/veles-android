## Why

A task that changes the connector must run the affected device cases on real phones and computers, which takes hours and needs the owner's devices. Most of these cases check our own logic, such as reconnecting, a stale address or a killed host. No table says which checks already have an automated test, so no case can be left out. The repository holds over 100 recorded logs of real runs with the real order, timing and errors. Replayed in tests, they cover this logic in CI, and device runs shrink to what only a device can show.

## What Changes

- New unit tests of the extension replay recorded runs against the current page, on the injected clock and with test phones that make fresh messages.
- A new browser script runs the built extension in Chromium with a simulated Native Messaging host: missing, removed, replaced and killed host, closed page, closed browser, stopped worker, toolbar button, copy.
- New tests of the native host replay recorded requests and Bluetooth results through its core with the fake backend.
- A table beside the device cases names, for every check, its automated tests and what only a real device can show. A unit test fails when the table and the cases, the tests or the documentation disagree.

**Which cases a task runs**
- From: no case counts as automated, so every affected case runs on devices.
- To: 21 of 45 cases are listed as automated and run with the full set, before a release or for a new version of an operating system or Chrome.
- Reason: automated tests cover all their checks.
- Impact: non-breaking. No case is deleted, and the rule for changes to the contract with real devices stays.

## Capabilities

### New Capabilities
- `device-case-coverage`: the table of device cases and automated tests, when a case counts as automated, and what the replay tests must show.

### Modified Capabilities

None.

## Impact

- `web-extension/test/connector/`, `web-extension/test/device-matrix/`, `web-extension/test/host-browser/`, `web-extension/scripts/`, `web-extension/package.json`
- `native-bridge/host/tests/`
- `docs/device-runs.md`, the README of the device tool, the documentation site
- `.github/components.json`: the checks of the extension and the native host also run when a record or another file changes that their tests read outside their folders
- The browser job of CI takes about half a minute longer. No product code, no contract and no dependency changes.
