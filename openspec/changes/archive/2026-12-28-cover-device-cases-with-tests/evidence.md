# Evidence

## A break of product code makes the new tests fail

Each line of product code was changed for one run and put back with `git checkout`.

| Kind of test | Break | Test that fails | Its message |
|---|---|---|---|
| Replay in the extension | `web-extension/src/trust/repository.ts`: the address of a proven link is not stored | `recorded-addresses.test.ts`, 8 of 12, among them `stale-address: keeps the address while the tries fail, then stores the new one` | `expected undefined to be 'address-3'` |
| Replay in the extension | `web-extension/src/connector.ts`: a dead address is never dropped | `recorded-addresses.test.ts`, both `stale-address` runs | `expected 'address-1' to be undefined` |
| Browser with a simulated host | `web-extension/src/background.ts`: the launcher ignores the answer of the open page | `test-host-browser.mjs`, part "Toolbar, worker, copy, store" | `the toolbar button leaves one connector page` (`2 !== 1`) |
| Replay in the native host | `native-bridge/host/src/core.rs`: no release at the end of the core | `recorded_runs.rs`: `end_of_input_releases_both_links` and `end_of_input_releases_an_open_connect` | `assertion failed: all || calls.contains(&Call::Disconnect(conn))`, 15 passed and 2 failed |


The second break passed the first form of the stale-address test, since the next proven link stores the
new address over the old one. The test now also reads the store while the search runs.
