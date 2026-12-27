# Ledger of the deferred connector verification (#127)

One line for each checkbox of #127 and platform. Results: `PASS`, `FAIL`, `NOT RUN`, `REUSED`,
`EXCEPTION` (the owner's decision) and `SIMULATED` (a unit test stands for it).

| Item | Platform | Implementation | Unit test | Evidence | Result | What is not shown |
|---|---|---|---|---|---|---|
| 1.1 Denied Bluetooth access shows the guidance | Windows | — | — | — | NOT RUN | Not applicable: the case exists only on macOS |
| 1.1 Denied Bluetooth access shows the guidance | macOS | PR #126 | connector-app.test.ts, view-model.test.ts | 34c2a40/macos/permission-attempt | EXCEPTION | Owner, 2026-12-27: accepted and dropped. The switch needs the owner's Touch ID or password |
| 1.2 Restored access works with the same profile, extension and trust | macOS | PR #126 | connector-app.test.ts | 34c2a40/macos/permission-attempt | EXCEPTION | Owner, 2026-12-27: accepted and dropped. As 1.1 |
| 1.3 Guidance stays until success; a non-Mac connection clears it | macOS | PR #126 | connector-app.test.ts, view-model.test.ts | 34c2a40/macos/permission-attempt | EXCEPTION | Owner, 2026-12-27: accepted and dropped. As 1.1. The clearing by a known non-Mac bridge is shown only by the unit tests |
| 1.4 Stable signing identity; owner actions recorded | macOS | test-app rule | — | 273add6/manifest.json | PASS | A debug identity; nothing is claimed for a release identity |
| 2.1 Missing host, incompatible host, radio off, no adapter, service denied: guidance and classification | Windows | PR #126; 273add6 | bluetooth-return.test.ts, connector-app.test.ts | 273add6/windows.md F2 | PASS | All but the adapter, which has its own line |
| 2.1 No Bluetooth adapter | Windows | PR #126 | connector-app.test.ts | 273add6/windows/no-adapter-attempt | EXCEPTION | Owner, 2026-12-27: accepted and dropped. The behaviour without an adapter |
| 2.1 Missing host, incompatible host, radio off: guidance and classification | macOS | PR #126 | bluetooth-return.test.ts, connector-app.test.ts | 273add6/macos.md F2 | PASS | No adapter and service held have their own line |
| 2.1 No adapter; service held by another program | macOS | — | — | — | EXCEPTION | Owner, 2026-12-26: no adapter and service lock on macOS are not run |
| 2.2 Radio or permission failure while scanning and while connected, with recovery | Windows | 273add6 | bluetooth-return.test.ts | 273add6/windows.md F2; 34c2a40/windows/radio-off-search-2 | PASS | Permission failure: macOS only. The first scanning run failed (83d35ae) and led to a fix |
| 2.2 Radio or permission failure while scanning and while connected, with recovery | macOS | PR #126; 273add6 | bluetooth-return.test.ts | 273add6/macos.md F2 | FAIL | Radio: after off and on a phone is refused as already connected, #257. Permission: not run, see 1.1 |
| 2.3 No Bluetooth work before negotiation, no ambiguous send replay, no harm to another phone | Windows | PR #126 | integration.test.ts, outgoing-audit.test.ts | 273add6/windows.md F2, F3 | PASS |  |
| 2.3 No Bluetooth work before negotiation, no send replay, no harm to another phone | macOS | PR #126 | integration.test.ts, outgoing-audit.test.ts | 273add6/macos.md F2, F3 | PASS |  |
| 3.1 Five endings as separate cases with two links and a pending request | Windows | PR #126 | integration.test.ts, lifecycle.test.ts | 273add6/windows.md F3 | PASS | The pending request is a connect to a device that never answers, made by the tool |
| 3.1 Five endings as separate cases with two links and a pending request | macOS | PR #126; 03ad714 | integration.test.ts, lifecycle.test.ts | 273add6/macos.md F3 | PASS | Runs on three commits; the pending request is made by the tool |
| 3.2 Local completion, cleanup, fresh generations, survivor, link release with bounds | Windows | PR #126 | port.test.ts, integration.test.ts | 273add6/windows.md F3 | PASS | Link times carry about 0.19 s of clock uncertainty. Queue and payload cleanup inside the host is not observed |
| 3.2 Local completion, cleanup, fresh generations, survivor, link release with bounds | macOS | PR #126 | port.test.ts, integration.test.ts | 273add6/macos.md F3 | PASS | Queue and payload cleanup inside the host is not observed |
| 3.3 Last output, stdout closure and host exit | Windows | — | — | 273add6/windows/close/timings.txt | EXCEPTION | Owner, 2026-12-26: strict proof of the last stdout byte and pipe closure stays with #125. Host exit and last message are recorded |
| 3.3 Last output, stdout closure and host exit | macOS | — | — | 273add6/macos.md F3 | EXCEPTION | Owner, 2026-12-26: as on Windows, stays with #125. The exit is observed, without a code |
| 3.4 port_closed is not a host acknowledgement; per-request host outcomes | Windows | PR #126 | port.test.ts 'synthesizes exactly one port_closed per pending request and ignores repeat disconnects' | 273add6/windows.md F3 | SIMULATED | The exact-once local outcome is not visible on the device |
| 3.4 port_closed is not a host acknowledgement; per-request host outcomes | macOS | PR #126 | port.test.ts | 273add6/macos.md F3 | SIMULATED | The exact-once local outcome is not visible on the device |
| 4.1 Unexpected loss: finite retries and recovery; a dead host is reopened first | Windows | PR #126 | reconnect tests (hints-reconnect.test.ts, remembered-phones.test.ts) | 273add6/windows.md F4 | PASS |  |
| 4.1 Unexpected loss: finite retries and recovery; a dead host is reopened first | macOS | PR #126 | hints-reconnect.test.ts, remembered-phones.test.ts | 273add6/macos.md F4 | PASS |  |
| 4.2 Stale and invalid hints, fallback to search, hint saved only after authentication | Windows | PR #126 | remembered-phones.test.ts | 273add6/windows.md F4 | PASS |  |
| 4.2 Ambiguous hint | Windows | reconnect-recovery change | — | ../reconnect-recovery/a5cd33e/ | REUSED | Not repeated on this commit |
| 4.2 Stale and invalid hints, fallback to search, hint saved only after authentication | macOS | PR #126 | remembered-phones.test.ts | 273add6/macos.md F4 | PASS |  |
| 4.2 Ambiguous hint | macOS | reconnect-recovery change | — | — | EXCEPTION | Owner, 2026-12-27: accepted and dropped. The earlier record had one phone, so it shows no choice between phones |
| 4.3 Another failure does not stop a recovery; obsolete work cannot post into a new generation | Windows | PR #126 | remembered-phones.test.ts 'drops the wait with its port' | 273add6/windows.md F4; 34c2a40/windows/f4 | PASS | A search for one phone delays the return of the other until it finds the first, at most 300 s |
| 4.3 Another failure does not stop a recovery; obsolete work cannot post into a new generation | macOS | PR #126 | remembered-phones.test.ts | 273add6/macos.md F4; 34c2a40/macos/f4/kill-scheduled-2 | PASS | As on Windows, a running search delays another phone, at most 300 s |
| 4.4 Disconnect, shutdown and closing suppress recovery; no send replayed | Windows | PR #126; 02d10a1 | connector-app.test.ts | 273add6/windows.md F3, F4 | PASS |  |
| 4.4 Disconnect, shutdown and closing suppress recovery; no send replayed | macOS | PR #126; 03ad714 | connector-app.test.ts | 273add6/macos.md F3, F4 | PASS |  |
| 5.1 Late old-port events change nothing while links carry traffic | Windows | PR #126 | controller.test.ts, integration.test.ts | 34c2a40/windows/f5 | PASS | The events are real; their late delivery is injected |
| 5.1 Late old-port events change nothing while links carry traffic | macOS | PR #126 | controller.test.ts, integration.test.ts | 273add6/macos.md F5 | PASS | The events are real; their late delivery is injected. One code from one phone came after the replay |
| 5.2 Integrated evidence at the real port boundary (apart from old outgoing handles) | Windows | device-matrix tool | tap.test.ts | 273add6/windows.md F5 | PASS |  |
| 5.2 Integrated evidence at the real port boundary | macOS | device-matrix tool | tap.test.ts | 273add6/macos.md F5 | PASS |  |
| 6.1 Real toolbar clicks: one owner and port, right window in front, restored and duplicate pages | Windows | PR #126 | ownership.test.ts | 273add6/windows.md F6 | PASS | Restore by --restore-last-session; duplicate by chrome.tabs.duplicate |
| 6.1 Real toolbar clicks: one owner and port, right window in front, restored and duplicate pages | macOS | PR #126 | ownership.test.ts | 273add6/macos.md F6 | PASS | Restore by --restore-last-session; duplicate by chrome.tabs.duplicate |
| 6.2 The click reaches the actual service worker, also after a restart | Windows | PR #126 | ownership.test.ts | 273add6/windows.md F6 | PASS |  |
| 6.2 The click reaches the actual service worker, also after a restart | macOS | PR #126 | ownership.test.ts | 273add6/macos.md F6 | PASS |  |
| F1 Duplicate page finds the owner after a worker restart | both | this change (ownership.ts) | ownership.test.ts 'finds the owner again after a restart' | 955617c/connector-browser.txt | PASS | Shown in Chrome for Testing by test:connector-browser. No device row opens a duplicate after a worker restart |
| F2 Independent audit of every posted envelope | both | this change (contract-oracle.ts) | outgoing-audit.test.ts | npm test | PASS | Unit and device-judge level |
| E1 Per-platform ledger; defects fixed with regressions and gates | both | this file | — | ledger.md | PASS |  |
| E2 Verdicts bound to sources, identities, context and times | both | manifest.json | — | 273add6/, 03ad714/, 34c2a40/ manifest.json | PASS | Windows host unsigned, extension unpacked, debug app. The 72aa368 manifest has no archive hash |
| E3 Failed attempts kept, privacy-reviewed records, checksums | both | — | — | SHA256SUMS | PASS | Raw logs stay private; attempts that do not count are named in windows.md and macos.md |
| E4 Independent adjudication of raw records | both | — | — | adjudication.md | PASS | An agent that ran no case; its findings and the second pass are in the file |
| E5 #88, #102, #125 and the connector documentation reconciled | both | — | — | docs/otp-07-connector.md; comments of 2026-12-27, pull request #258 | PASS |  |
