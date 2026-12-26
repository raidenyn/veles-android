## Why

OTP-07 shipped with a bounded smoke test on real computers. Its failure cases were moved to issue #127 and must be resolved before Gate C closes: denied Bluetooth,
errors of the real bridge, closing with work in flight, loss and reconnect, late events of an old port, and the click on the toolbar button. Two review findings came
along. One is a defect that users can meet: after Chrome restarted the extension's worker, a second connector tab no longer finds the first one. The other is a gap in the tests: messages to
the bridge are checked by an independent oracle in one happy path only. After this change the defect is fixed, every message in the tests is checked, and each case has
a verdict on Windows and macOS, or a recorded reason why it has none.

## What Changes

**A second connector tab after a worker restart**
- From: it opens no second bridge, but it does not bring the first tab to the front.
- To: the worker finds the owner again and focuses its tab, in the window where the tab is now.
- Impact: non-breaking.

**What the second tab says**
- From: it can say that the other tab was focused although Chrome did not do it.
- To: it says so only when Chrome confirmed it; else it asks the user to go to the existing tab.
- Impact: non-breaking.

**Test auditor**
- From: one test compares seven messages with the frozen contract.
- To: an independent auditor follows each fake port of the unit tests in both directions and fails the test on a message that the contract does not allow.

**Device matrix**
- New development tool that records and disturbs the real port of the unmodified extension. It is not part of any package.
- The six case families run on Windows and macOS with two phones. A ledger names the result of every item; an agent that ran nothing adjudicates the raw records.
- Defects that the runs show are fixed in this change with a regression test.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chrome-connector-page`: new requirements for the one tab that owns the bridge, and for what a second tab does and says.

## Impact

- Code: `web-extension/src/connector/ownership.ts` and `web-extension/src/connector.ts`. No change to the Native Bridge, the protocol, the Rust core or the Android app, and no new dependency.
- Tests: `web-extension/test/connector/`, new `web-extension/test/device-matrix/`, `web-extension/scripts/test-connector-browser.mjs`.
- Documents: `docs/otp-07-connector.md`, the OTP-07 paragraph of the RFC, and evidence in `docs/evidence/otp07-follow-up/`.
- Devices: Bluetooth of both computers goes off and on, the PC's adapter is disabled for a moment, and one permission switch on the Mac is turned off and on. No reboot. All is restored.
- Issues: #127 closes with the ledger; #88, #102 and #125 get a comment that links it.
