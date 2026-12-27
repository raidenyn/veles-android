## 1. The second tab finds the owner

- [x] 1.1 After a worker restart, and when the owner tab moved to another window, a second connector page focuses the owner; it says "focused" only when Chrome confirmed it; without Web Locks a restarted worker grants no second owner. Unit tests prove each. (evidence: npm test 1644 passed, typecheck, lint, format, complexity at d52aba4)
- [x] 1.2 The packaged-browser check stops the real service worker and moves the owner tab, and passes in Chrome for Testing. (evidence: test:connector-browser with Chrome for Testing 159; fails without the owner query, at d52aba4)

## 2. Every message is checked

- [x] 2.1 `OutgoingAudit` enforces the rules of design D2; its own tests prove one violation for each rule and none for each of the seven requests, the connect by address and the error variants. (evidence: outgoing-audit.test.ts in npm test 1691 passed at 7d34295)
- [x] 2.2 Every fake native port of the unit tests is audited, a violation fails its test, and each exempt port names its reason; the full unit test run passes. (evidence: npm test 1691 passed, typecheck, lint, format at 7d34295; no unit-test port is exempt)

## 3. The device tool

- [x] 3.1 The tap records, closes, holds and replays as design D3 says; unit tests with a fake port prove that it passes everything through unchanged when no control is used. (evidence: tap.test.ts in npm test 1717 passed at 3e3d5c0)
- [x] 3.2 The judge and the redaction are proven by unit tests with good and bad logs; no raw handle, address, label or record is left in a redacted log. (evidence: judge.test.ts in npm test 1717 passed at 3e3d5c0)
- [x] 3.3 The driver runs a session with the built extension in a local Chrome for Testing against a fake host, and writes a log that the judge passes; no built package contains the tool. (evidence: close, tab, reconnect and no-tap cases clean in Chrome for Testing 159 with the fake host; build and test:bundle output holds no device-matrix, at 3e3d5c0)

## 4. Review and frozen commit

- [x] 4.1 The whole branch is reviewed and the verify gate passes on the commit that the devices test. (evidence: whole-branch review 3 rounds clean, verify task-end PASS and push; frozen commit 72aa368; a Windows run then found a row that read "Connected without codes" during Disconnect, fixed test-first in 02d10a1; a later run found that radio off during an open pairing search showed nothing, fixed test-first in 273add6, the commit that most device rows use; the earlier rows use 83d35ae, whose product code is that of 02d10a1)

## 5. Runs on Windows

- [x] 5.1 Setup: production host, development extension, two paired phones, a session without the tap equal to one with it, and the manifest with all identities. (evidence: windows.md setup: page texts and phone trace kinds equal with and without the tool; 273add6/manifest.json)
- [x] 5.2 F2 errors: every Windows row has a result with page text, codes and recovery. (evidence: windows.md F2: every row has a result; no adapter NOT RUN)
- [x] 5.3 F3 closing: five endings, each twice, with page outcomes, exit code and time, and link release at both phones. (evidence: windows.md F3: all counted runs clean, exit codes and link release recorded)
- [x] 5.4 F4 loss and F5 late events: every row has a result; the judge finds no replayed send and no crossed record. (evidence: windows.md F4 and F5: every row has a result, judgements clean)
- [x] 5.5 F6 toolbar: real clicks; every row has one owner, one host process and the right window in front. (evidence: windows.md F6: real clicks, one owner and one host in every row)

## 6. Runs on macOS

- [x] 6.1 Setup as in 5.1 with the canonical signed test app. (evidence: 34c2a40/manifest.json, macos section; macos.md setup)
- [x] 6.2 F1 permission denied and restored, with exact text and screenshots, without a reset and with the same profile, extension and phones. (evidence: not run; the owner accepted and dropped the case on 2026-12-27, brainstorm.md and ledger.md, at ce33888)
- [x] 6.3 F2 errors, except the two approved exceptions. (evidence: macos.md F2: every row has a result; radio off FAIL, #257)
- [x] 6.4 F3 closing, F4 loss, F5 late events and F6 toolbar, as on Windows. (evidence: macos.md F3 to F6 and the ledger)

## 7. Ledger and closing

- [x] 7.1 The ledger has a line for each item of the issue and platform with its result; the evidence has a manifest and checksums and holds no private data; failed attempts are kept. (evidence: ledger.md, manifests and SHA256SUMS; attempts named in windows.md and macos.md)
- [x] 7.2 An agent that ran no case adjudicated the raw records, and the ledger agrees with it. (evidence: adjudication.md, two passes; the corrections of the second are applied)
- [x] 7.3 `docs/otp-07-connector.md` and the RFC paragraph point to the ledger and say what is not shown; #88, #102 and #125 have a comment with the link; both computers and both phones are as before. (evidence: otp-07-connector.md and the RFC at 9dae6e6; comments on #88, #102, #125 for pull request #258; PC, phones and Mac restored, the Mac test folder removed; five test notifications remain on phone B, reported to the owner; b1f20a8)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
