## 1. The refusal of an old link

- [x] 1.1 `ReconnectPolicy` gives a cycle three new attempts after a `renewed` outcome, the first after 5 seconds; unit tests show the delays, the new count and that a cancel ends it (evidence: test/connector/hints-reconnect.test.ts at 4ab27d1e)
- [x] 1.2 A session that the phone rejects in the handshake opens as `refused`; unit tests show it, also when the link ends at once, and that another failed handshake stays `failed` (evidence: test/connector/sessions.test.ts at 4ab27d1e)
- [x] 1.3 An automatic attempt that ends in a phone's first rejection on a port renews its cycle and adds no failure to the row; unit tests on the injected clock show two phones that are each denied twice, then refuse, then connect without a click, and that a second rejection, a link that proves another phone, a Connect by the user, a try of a search and a new port behave as specified (evidence: test/connector/remembered-phones.test.ts, automatic-tries.test.ts, phones.test.ts at 4ab27d1e)
- [x] 1.4 `docs/otp-07-connector.md` names the refusal of an old link, the renewal and the reason (evidence: npm run format:check at 4ab27d1e)

## 2. Checks and device runs

- [x] 2.1 `coverage.json` has no fault for `close-host-killed` and names the new test, and the tests of the case choice use a made-up fault (evidence: test/device-matrix/affected.test.ts at 4ab27d1e)
- [x] 2.2 Format, lint, types, all extension tests, the browser check and the complexity check pass (evidence: npm test, test:browser in the Playwright image, verify gate turn-end at 4ab27d1e)
- [x] 2.3 `close-host-killed` passes on Windows with an unchanged case file, in a full run and in repeated rehearsals (evidence: device-matrix run and five of six rehearsals on Windows, the failed one before the kill, at 3bda9eeb)
- [x] 2.4 `smoke` and the other affected cases pass on Windows, or the report says which run was not possible and why (evidence: device-matrix run of six cases on Windows, all clean, at 3bda9eeb)
- [x] 2.5 `docs/evidence/device-runs/host-killed-during-connect.md` records the cause with the phones' trace and the runs, without private data; `case-seconds.json` has the Windows time, and the devices are as they were before (evidence: docs/evidence/device-runs/host-killed-during-connect.md and test/device-matrix tests at 7063c587)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
