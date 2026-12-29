## 1. Tries for all lost phones

- [x] 1.1 `SearchTrials` keeps its marks for each phone and takes a list of wanted phones; its unit tests show the order, one try per phone and device, the turn of the next phone after passed-over devices, no repeated read of unreadable addresses, and states and choices for one phone (evidence: test/connector/search-trials.test.ts at 69bb2e63)
- [x] 1.2 The page tries found devices for the waiting phones too; unit tests on the injected clock show two lost phones and one found device whose first try is for the wrong phone, the second phone then connects without a click, and the first phone keeps its row, its search and its text (evidence: test/connector/automatic-tries.test.ts at 69bb2e63)
- [x] 1.3 A choice for a device that became a waiting phone's link is dropped, and a choice for a device that is tried for another phone is next; unit tests show both (evidence: test/connector/automatic-tries.test.ts at 69bb2e63)

## 2. The recorded device case

- [x] 2.1 The replay host answers a request as another recorded one when a test names it; a unit test shows it, and that an unnamed request still fails (evidence: test/connector/recorded-host.test.ts at 69bb2e63)
- [x] 2.2 The replay of `other-fails` shows the second phone connected while the first one is searched for, both phones connected at the end, and one scan (evidence: test/connector/recorded-endings.test.ts at 69bb2e63)
- [x] 2.3 `coverage.json` has no fault for `other-fails`, `docs/device-runs.md` lists it as automated, and the test of failing cases uses a made-up fault (evidence: test/device-matrix/affected.test.ts at 69bb2e63)
- [x] 2.4 `docs/otp-07-connector.md` says for which phones a device is tried (evidence: npm run format:check at 69bb2e63)

## 3. Checks and device runs

- [x] 3.1 Format, lint, types, all extension tests, the browser check and the complexity check pass (evidence: npm test, npm run test:browser, verify gate turn-end at 58dfea3)
- [x] 3.2 `other-fails` passes on Windows and on macOS with an unchanged case file, or the report says which run was not possible and why (evidence: docs/evidence/device-runs/lost-phone-returns.md, Windows and macOS at 69bb2e63)
- [x] 3.3 `smoke` passes on both computers and the other affected cases pass on Windows, or the report says which run was not possible and why (evidence: docs/evidence/device-runs/lost-phone-returns.md at 69bb2e63)
- [x] 3.4 `docs/evidence/device-runs/lost-phone-returns.md` records the runs without private data, and the devices are as they were before (evidence: docs/evidence/device-runs/lost-phone-returns.md at 69bb2e63)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
