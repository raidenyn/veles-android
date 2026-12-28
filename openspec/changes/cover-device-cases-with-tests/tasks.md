## 1. Replay in the extension

- [x] 1.1 `recorded-host.ts` answers requests from a record, ends links and ports at the recorded times and plays the phones; `SessionClock` has `nextDue`; `recorded-host.test.ts` shows with a small made-up record that a late request gets its answer after the recorded delay, that an open request stays open, that an unexpected request fails with record and request, and that a second port has its own answers (evidence: `recorded-host.test.ts` 5/5 at b1aec55e)
- [x] 1.2 `recorded-addresses.test.ts` covers the rows of D3 for stale, made-up, unusable and ambiguous addresses, the held service and the absent phone, each naming its record (evidence: `recorded-addresses.test.ts` 12/12 at f8de5ac0)
- [x] 1.3 `recorded-endings.test.ts` covers the rows of D3 for disconnect, shutdown, stopped app, the other failing phone, killed host (three cases), closed port, Retry and late events, with the quiet times at the end (evidence: `recorded-endings.test.ts` 14/14 at f58f2502)
- [x] 1.4 `recorded-radio.test.ts` covers the rows of D3 for Bluetooth off and on with links, for a long time, during a search, with the pairing panel, and with codes in the pull (evidence: `recorded-radio.test.ts` 7/7 at 6b64675c)

## 2. Replay in the native host

- [x] 2.1 `recorded_runs.rs` replays the records of D3 marked H through the core and compares every event; what the core decides itself is not injected (evidence: `recorded_runs.rs` 17/17 at e3514d6b)
- [x] 2.2 The end of the input with two open links, and with an open connect, gives every link and scan to the backend for release; `cargo test --locked` passes (evidence: `end_of_input_releases_*`, `cargo test --locked` at e3514d6b)

## 3. Browser with a simulated host

- [x] 3.1 `simulated-host.ts` and `test-host-browser.mjs` start Chromium with a host process whose phones sign in and deliver a code; the part "Registration" of D5 passes (evidence: part Registration of `test-host-browser.mjs` passes in Chromium 145 and 159 at 9c64ff1b)
- [x] 3.2 The part "Host" passes: replaced host, killed host, Retry (evidence: part Host passes in Chromium 145 and 159 at 9c64ff1b)
- [x] 3.3 The part "Page and browser" passes: new page, closed browser, codes posted meanwhile, expired code (evidence: part Page and browser passes at 24f2f8e4)
- [x] 3.4 The part "Toolbar, worker, copy, store" passes (evidence: part Toolbar, worker, copy, store passes at 24f2f8e4)
- [x] 3.5 `npm run test:browser` runs the script; it passes three times in a row in Chromium 145 and in the local one, and the documents that list the browser checks name it (evidence: three runs in a row each in Chromium 145 and 159, 16/16 checks, 22 s; `docs/ci.md` names the script at 24f2f8e4)

## 4. Table

- [x] 4.1 `coverage.ts` and `coverage.test.ts` find a missing case or check, an empty row, a test that does not exist, and a list that differs from the table, each shown with a made-up table (evidence: `coverage.test.ts` made-up tables at 5c44d07f)
- [x] 4.2 `coverage.json` has all cases and checks by D3 with the real test names; the check passes on the repository (evidence: `coverage.test.ts` on the repository, 21 cases automated at 5c44d07f)
- [x] 4.3 `docs/device-runs.md` lists the automated cases and says when they run; the README of the device tool explains the table; the `ci-paths` of the extension and the native host name the files outside their folders that the tests read (evidence: `scripts/components.py check`, `test_components.py` 89/89, list and README at 5c44d07f)

## 5. Proof and close

- [x] 5.1 One deliberate break of product code for each kind of test makes a new test fail and is put back; `evidence.md` has the break, the test and its message (evidence: `evidence.md`, four breaks at 0479208a)
- [x] 5.2 All tests of the extension and the host, lint, types, format, complexity, `check_site.py` and the verify gate pass; the documentation page of the new capability is prepared for the archive step (evidence: `npm test` 2181 passed, lint, types, format, `test:browser`, `bridgeHostTest`, complexity, `check_site.py`, verify gate turn-end; page prepared for the archive step at 0479208a)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
