## 1. Phone

- [x] 1.1 `SharingGattServer` reports a refused link and its end; `SharingState` and `DesktopSharing` expose it. Tests: eight subscribed clients keep exchanging records while the ninth is refused, a freed slot is used, the report ends on a leave and on close. (evidence: sharing unit tests at aae7ed8)
- [x] 1.2 The Connections screen shows the refusal text in a polite live region, and hides it when the state ends. Tests of the view model and the screen pass. (evidence: connections unit tests and 16 screen tests on NE2215 at 4387720)
- [x] 1.3 `MultiPeerIsolationTest` proves separate keys, record numbers, queues and ends for two computers on one `SessionHost`. (evidence: MultiPeerIsolationTest and sharing unit tests at 5da3497)

## 2. Connector page

- [x] 2.1 A timeout of `connect`, `disconnect` or `send` reaches only the caller of the port; the other failures of the port are reported as before. (evidence: npm test at ebdae53)
- [x] 2.2 `timeout` and `cap_exceeded` of a connect show on the phone's row with their texts; a full limit starts no search and drops no address. (evidence: npm test at ebdae53)
- [x] 2.3 A failed disconnect shows on the phone's row, and a send without an answer leads to the reconnect of that phone only; the other phones keep their actions. (evidence: npm test at 400fa28)
- [x] 2.4 `multi-phone.test.ts` proves the isolation of two phones: slow, failed, removed, wrong handle, equal names, equal codes at one time. (evidence: multi-phone.test.ts in npm test at 5717da1)

## 3. Evidence tools

- [x] 3.1 Debug builds of the app record, save and end a trace on the running service, and occupy slots; the release guard passes. (evidence: unit tests and releaseHookGuard at 1d4d488)
- [x] 3.2 Development builds of the extension record a bounded trace of record hashes for each handle; the bundle guard passes. (evidence: npm test and test:bundle at f8cdfa6)
- [x] 3.3 `docs/checks/multi_peer_evidence.py` accepts a good pair of traces and rejects each fault of design D5, shown by unit tests. (evidence: docs/checks unit tests at b2fee78)

## 4. Documentation and checks

- [x] 4.1 `docs/otp-19-multi-peer.md` holds topologies, limits, the best-effort rule for profiles and the runbook; `docs/otp-07-connector.md` and `docs/android.md` point to it or name the change. (evidence: check_site and check_agent_files at 26fbd7c)
- [x] 4.2 All project checks pass and the whole branch is reviewed before the device runs; findings are fixed. (evidence: turn-end gate, sessionLoopbackCheck, Android and extension checks, whole-branch review and re-review at 33c83c0)

## 5. Real devices

- [x] 5.1 Topology A, one phone with Windows and macOS, runs twice with every case of the plan, including the refused ninth client; the evaluator's verdicts are stored. (evidence: d777bc8 cases a1 to a8 in docs/evidence/otp19-multi-peer/d777bc8; deviations in its manifest.json and adjudication.md)
- [x] 5.2 Topology B, one computer with two phones, runs twice on Windows and twice on macOS with every case of the plan; the verdicts are stored. (evidence: d777bc8 cases b1 to b7 in docs/evidence/otp19-multi-peer/d777bc8; deviations in its manifest.json and adjudication.md)
- [x] 5.3 Two Chrome profiles on one computer are observed, and the document says what was seen. (evidence: two-profiles in d777bc8, refused-link in 88e8cca; docs/otp-19-multi-peer.md)
- [x] 5.4 `docs/evidence/otp19-multi-peer/` holds the manifest, raw captures, checksums and an adjudication by an agent that did not run the cases; defects are fixed and rerun, or filed as issues that name the Gate C task. (evidence: evidence at 9e4b913; one defect fixed in 88e8cca and rerun, the reconnect gaps filed as #241)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
