# Ledger of the deferred connector verification (#127)

One line for each checkbox of #127 and platform. Results: `PASS`, `FAIL`, `NOT RUN`, `REUSED`,
`EXCEPTION` (the owner's decision) and `SIMULATED` (a unit test stands for it).

| Item | Platform | Implementation | Unit test | Evidence | Result | What is not shown |
|---|---|---|---|---|---|---|
| 1.1 Denied Bluetooth access shows the guidance | Windows | — | — | — | EXCEPTION | The case exists only on macOS |
| 1.1 Denied Bluetooth access shows the guidance | macOS | PR #126 | connector-app.test.ts, view-model.test.ts | — | NOT RUN |  |
| 1.2 Restored access works with the same profile, extension and trust | macOS | PR #126 | connector-app.test.ts | — | NOT RUN |  |
| 1.3 Guidance stays until success; a non-Mac connection clears it | macOS | PR #126 | connector-app.test.ts, view-model.test.ts | — | NOT RUN |  |
| 1.4 Stable signing identity; owner actions recorded | macOS | test-app rule | — | — | NOT RUN |  |
| 2.1 Missing host, incompatible host, radio off, no adapter, service denied: guidance and classification | Windows | PR #126; 273add6 | bluetooth-return.test.ts, connector-app.test.ts | 273add6/windows.md F2 | PASS | All but the adapter, which has its own line |
| 2.1 No Bluetooth adapter | Windows | PR #126 | connector-app.test.ts | 273add6/windows/no-adapter-attempt | NOT RUN | The behaviour without an adapter |
| 2.1 Missing host, incompatible host, radio off: guidance and classification | macOS | — | — | — | NOT RUN |  |
| 2.1 No adapter; service held by another program | macOS | — | — | — | EXCEPTION | Owner, 2026-12-26: no adapter and service lock on macOS are not run |
| 2.2 Radio or permission failure while scanning and while connected, with recovery | Windows | 273add6 | bluetooth-return.test.ts | 273add6/windows.md F2 | PASS | Permission failure: macOS only. The first scanning run failed (83d35ae) and led to a fix |
| 2.2 Radio failure while scanning and while connected | macOS | — | — | — | NOT RUN |  |
| 2.3 No Bluetooth work before negotiation, no ambiguous send replay, no harm to another phone | Windows | PR #126 | integration.test.ts, outgoing-audit.test.ts | 273add6/windows.md F2, F3 | PASS |  |
| 2.3 No Bluetooth work before negotiation, no send replay | macOS | — | — | — | NOT RUN |  |
| 3.1 Five endings as separate cases with two links and a pending request | Windows | PR #126 | integration.test.ts, lifecycle.test.ts | 273add6/windows.md F3 | PASS | The pending request is a connect to a device that never answers, made by the tool |
| 3.1 Five endings with a pending request | macOS | — | — | — | NOT RUN |  |
| 3.2 Local completion, cleanup, fresh generations, survivor, link release with bounds | Windows | PR #126 | port.test.ts, integration.test.ts | 273add6/windows.md F3 | PASS | Times carry the clock uncertainty of the record. Queue and payload cleanup inside the host is not observed |
| 3.2 Cleanup, fresh generations, link release | macOS | — | — | — | NOT RUN |  |
| 3.3 Last output, stdout closure and host exit | Windows | — | — | 273add6/windows/close/timings.txt | EXCEPTION | Owner, 2026-12-26: strict proof of the last stdout byte and pipe closure stays with #125. Host exit and last message are recorded |
| 3.3 Last output, stdout closure and host exit | macOS | — | — | — | NOT RUN |  |
| 3.4 port_closed is not a host acknowledgement; per-request host outcomes | Windows | PR #126 | port.test.ts 'synthesizes exactly one port_closed per pending request and ignores repeat disconnects' | 273add6/windows.md F3 | SIMULATED | The exact-once local outcome is not visible on the device |
| 3.4 port_closed is not a host acknowledgement | macOS | — | — | — | NOT RUN |  |
| 4.1 Unexpected loss: finite retries and recovery; a dead host is reopened first | Windows | PR #126 | reconnect tests (hints-reconnect.test.ts, remembered-phones.test.ts) | 273add6/windows.md F4 | PASS |  |
| 4.1 Unexpected loss and recovery | macOS | — | — | — | NOT RUN |  |
| 4.2 Stale and invalid hints, fallback to search, hint saved only after authentication | Windows | PR #126 | remembered-phones.test.ts | 273add6/windows.md F4 | PASS |  |
| 4.2 Ambiguous hint | Windows | reconnect-recovery change | — | ../reconnect-recovery/a5cd33e/ | REUSED | Not repeated on this commit |
| 4.2 Stale and invalid hints | macOS | — | — | — | NOT RUN |  |
| 4.3 Another failure does not stop a recovery; obsolete work cannot post into a new generation | Windows | PR #126 | remembered-phones.test.ts 'drops the wait with its port' | 273add6/windows.md F4 | PASS | A search for one phone delays the return of the other until it finds the first, at most 300 s |
| 4.3 Other failures do not stop a recovery | macOS | — | — | — | NOT RUN |  |
| 4.4 Disconnect, shutdown and closing suppress recovery; no send replayed | Windows | PR #126; 02d10a1 | connector-app.test.ts | 273add6/windows.md F3, F4 | PASS |  |
| 4.4 Deliberate endings suppress recovery | macOS | — | — | — | NOT RUN |  |
| 5.1 Late old-port events change nothing while links carry traffic | Windows | PR #126 | controller.test.ts, integration.test.ts | 273add6/windows.md F5 | PASS | The events are real; their late delivery is injected. Codes came more slowly than planned |
| 5.1 Late old-port events | macOS | — | — | — | NOT RUN |  |
| 5.2 Integrated evidence at the real port boundary (apart from old outgoing handles) | Windows | device-matrix tool | tap.test.ts | 273add6/windows.md F5 | PASS |  |
| 5.2 Evidence at the real port boundary | macOS | — | — | — | NOT RUN |  |
| 6.1 Real toolbar clicks: one owner and port, right window in front, restored and duplicate pages | Windows | PR #126 | ownership.test.ts | 273add6/windows.md F6 | PASS | Restore by --restore-last-session; duplicate by chrome.tabs.duplicate |
| 6.1 Real toolbar clicks | macOS | — | — | — | NOT RUN |  |
| 6.2 The click reaches the actual service worker, also after a restart | Windows | PR #126 | ownership.test.ts | 273add6/windows.md F6 | PASS |  |
| 6.2 The actual service worker | macOS | — | — | — | NOT RUN |  |
| F1 Duplicate page finds the owner after a worker restart | both | this change (ownership.ts) | ownership.test.ts 'finds the owner again after a restart' | test:connector-browser; 273add6/windows.md F6 | PASS | Proven in Chrome for Testing by test:connector-browser and on Windows by the duplicate and worker rows |
| F2 Independent audit of every posted envelope | both | this change (contract-oracle.ts) | outgoing-audit.test.ts | npm test | PASS | Unit and device-judge level |
| E1 Per-platform ledger; defects fixed with regressions and gates | both | this file | — | ledger.md | NOT RUN | Filled when both platforms ran |
| E2 Verdicts bound to sources, identities, context and times | Windows | manifest.json | — | 273add6/manifest.json | PASS | Host unsigned, extension unpacked, debug app |
| E3 Failed attempts kept, privacy-reviewed records, checksums | both | — | — | SHA256SUMS | NOT RUN | Raw logs stay private; a few first logs were not kept, see windows.md |
| E4 Independent adjudication of raw records | both | — | — | adjudication.md | NOT RUN |  |
| E5 #88, #102, #125 and the connector documentation reconciled | both | — | — | — | NOT RUN |  |
