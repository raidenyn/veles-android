## 1. Reconnect without a refusal

- [x] 1.1 A connect to an address whose link the page closed waits for the rest of 5 seconds, other connects do not; unit tests with the injected clock prove both. (evidence: npm test, typecheck, lint, format, complexity at ef6a7e9)
- [x] 1.2 While the page shows a radio failure it checks again after 5, 10, 20 and then every 30 s, and connects the free remembered phones once the radio is back; unit tests prove the delays, the stop, the held-back phone and that no scan is left. (evidence: npm test, typecheck, lint, format, complexity at ca96178)

## 2. Search that finds the phone

- [x] 2.1 The search list shows only unconnected devices of the latest scan of that search, newest first; unit tests prove it for repeats and for a phone connected by its address. (evidence: npm test, typecheck, lint, format, complexity at c3ec07f)
- [x] 2.2 A search tries the found devices one at a time until the known phone authenticates; unit tests prove order, once per search, passing over, the failure rules, the user's choice and a pairing code during a try. (evidence: npm test, typecheck, lint, format, complexity at e95b11c)
- [x] 2.3 The list and its text show the tries; the view tests and the connector browser check pass. (evidence: npm test, test:connector-browser with Chrome for Testing 159, test:bundle at 0ead56f)

## 3. No dead end

- [x] 3.1 A search whose scan ended closes and the row says to choose Connect; the waiting phone's search starts after a connect or after the pairing panel closed; a finished pairing panel never hides a search list; unit tests prove each. (evidence: npm test, typecheck, lint, format, complexity at 30cf255)

## 4. Documents

- [x] 4.1 The RFC has the dated amendment of the owner's decision, and `docs/otp-07-connector.md` and `docs/otp-19-multi-peer.md` state the behaviour, the limits and the user's step. (evidence: verify gate turn-end at 042c7e1)

## 5. Proof on devices

- [x] 5.1 The whole branch is reviewed and the verify gate passes on the commit that is tested. (evidence: whole-branch review 0 critical, 0 high, 5 low; verify gate task-end at a5cd33e)
- [x] 5.2 On a real Windows computer with two phones: Connect about 1 s after Disconnect, Bluetooth off and on, sharing off and on, app restart, and the same with a finished pairing panel; each reconnects or shows the documented step, and a second connected phone keeps its link. (evidence: docs/evidence/reconnect-recovery/a5cd33e/windows.md: every row passed; after an app restart the phone needs its own "Start again" step)
- [x] 5.3 On a Mac with a phone: sharing off and on, and app restart, reconnect without a choice. (evidence: docs/evidence/reconnect-recovery/a5cd33e/macos.md: both rows passed, permission grant reused)
- [x] 5.4 The results are in `docs/evidence/reconnect-recovery/<commit>/` with a manifest and checksums and without private data, the retests are linked from issue #102, and the devices are restored. (evidence: docs/evidence/reconnect-recovery/a5cd33e/, issue comment posted, devices restored)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
