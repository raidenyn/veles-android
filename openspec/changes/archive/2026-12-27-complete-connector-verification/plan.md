Planning: detailed

# Complete the Connector Verification: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (Execution is `direct`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the lost owner tab, check every message that the tests post, and give each item of #127 a verdict on Windows and macOS.

**Architecture:** `ownership.ts` learns to ask the pages who owns the bridge. `contract-oracle.ts` gets an auditor that all fake ports and the device tool use. The device tool in `web-extension/test/device-matrix/` wraps the real port of the unmodified extension; its driver runs the cases on one frozen commit, and a ledger records them.

**Tech Stack:** TypeScript, Vitest, Playwright core (present), Chrome for Testing, Node 26, `homepc`, `adb`, PowerShell, `osascript`.

**Spec:** `specs/chrome-connector-page/spec.md`, `design.md` (D1 to D5) and `brainstorm.md` of this change, and the text of issue #127. Read all four first.

## Global Constraints

- Product code changes only in `web-extension/src/connector/ownership.ts` and `web-extension/src/connector.ts`, except for a defect that a run shows. No host, protocol, Rust or Android change, and no new dependency.
- Unit tests use injected timers. No sleep and no wall clock.
- New functions score at most 15: `python3 -I verify/complexity/cli.py show <files>`. `assertOutgoingEnvelope` is at 12, `apiOffer` at 11: do not grow them.
- `web-extension/package.json` lists every test file in `scripts.test`. Add each new test file there.
- `contract-oracle.ts` imports nothing, and no file of `test/device-matrix/` imports the production validator.
- No stored file holds a code, key, installation id, raw handle, address or hint, label, account name or serial number.
- Neither computer is ever rebooted. No `tccutil reset`, no new signing identity, no uninstall and no data clear on a phone, no `adb kill-server`, `start-server` or `tcpip`.
- On the Mac only the switch `VelesOtpDebug` under Privacy & Security > Bluetooth may be changed, off and on again. A password or a new prompt is the owner's: ask in the thread.
- The Mac's normal Chrome and its host registration are not touched. Tests use a profile of their own with its own `NativeMessagingHosts` folder.
- Commits: `type(scope): description` with the attribution line of the session.

## Order and intermediate states

Setup once: `./gradlew rustWasm` in the repository root, then `npm ci` in `web-extension/`. Baseline: `npm test` passes with 1622 tests, 3 skipped. For the browser checks load `~/.cache/veles-cft/env.sh`.

- Tasks 1 and 2 do not depend on each other. Task 3 needs the auditor of Task 2. After each of them all unit tests pass.
- Task 4 freezes the commit. Tasks 5 to 8 test exactly that commit and commit only evidence and documents.
- Tasks 5, 6 and 7 use the same phones, so they run one after the other. Windows and macOS are never tested at the same time.
- Task 8 needs all results.
- A defect found in Tasks 5 to 7: use superpowers:systematic-debugging, fix it with a failing test first, repeat Task 4, and repeat the rows whose code changed. Keep the first result in the ledger.

## Review Focus

1. The owner tab is closed while the worker asks for it: the second page says to use the existing tab, nothing throws, and the next page can become the owner. Test in Task 1.
2. The page was released (navigated away) but its tab lives: it does not answer as owner. Test in Task 1.
3. A test posts through a port after the test body ended: the auditor reports it in that test, not in the next. Test in Task 2.
4. The tap is installed twice (page reload): one log line for each message, and a new port number. Test in Task 3.
5. A phone label or hint appears inside an error text of the page: the stored log does not hold it. Test in Task 3.

---

## Task 1: Find the owner again (tasks.md 1.1, 1.2)

**Files:**
- Modify: `web-extension/src/connector/ownership.ts`, `web-extension/src/connector.ts` (`createChromeConnectorOwnership`), `web-extension/scripts/test-connector-browser.mjs` (part 4)
- Test: `web-extension/test/connector/ownership.test.ts`

**Interfaces (produces):**
```ts
export const CONNECTOR_OWNER_QUERY_TYPE = 'veles.connector.owner-query';
// ConnectorOwnershipApi gets
currentTab?: () => Promise<{ id?: number; windowId?: number } | undefined>;
// ConnectorOwnershipCoordinator
private livingOwner(): Promise<ConnectorOwner | null>;
```

- [ ] **Step 1: Failing worker tests.** Extend `backgroundApi` with a reply for the query and a settable result of `tabs.get`. `restarted` is a new coordinator that saw no claim. `owner-here` means `{ type: CONNECTOR_OWNER_HERE_TYPE, documentId: 'doc-a', tabId: 10, windowId: 2 }`.
  - `'finds the owner again after a restart'`: query answered with `owner-here` → focus gives `{ focused: true, owner: { tabId: 10, windowId: 2 } }`, `focusCalls` is `['window:2', 'tab:10']`, `currentOwner()` is `doc-a`.
  - `'asks when the recorded owner is dead'`: record `doc-x` in tab 9 whose probe is silent, query answers `doc-a` → tab 10 is focused.
  - `'focuses the window that holds the tab now'`: `doc-a` recorded in window 2, `tabs.get` gives `{ id: 10, windowId: 7 }` → `['window:7', 'tab:10']` and `owner.windowId` 7.
  - `'refuses a second page without a lock after a restart'`: query answered, `claim('doc-b', 11)` without lock → `granted: false`, owner tab 10.
  - `'grants a lock holder without asking'`: `claim('doc-b', 11, true)` → granted, no query sent.
  - `'grants the first page when nobody answers'`: the query is rejected, unanswered until the time limit, or answered with each of `documentId: ''`, `tabId: -1`, `windowId: 1.5` → granted.
  - `'reports no focus when the owner closed meanwhile'` (Review Focus 1): query answered, `tabs.get` or `tabs.update` rejects → `focused: false`; a later claim of `doc-b` with the lock is granted.
- [ ] **Step 2: Failing page tests** with `pageApi` extended by `currentTab` (default `{ id: 5, windowId: 1 }`). Call the registered listener with the query:
  - owner: returns `true` and answers `{ type: CONNECTOR_OWNER_HERE_TYPE, documentId: 'doc-page', tabId: 5, windowId: 1 }`;
  - before a claim, after a refused claim and after `release()` (Review Focus 2): returns `false` and never answers;
  - `release()` while `currentTab` is pending, a rejected `currentTab`, and a tab without an id: answers `undefined`;
  - `'names the owner tab only when Chrome focused it'`: focus answer `{ focused: false, owner }` → the outcome has no `ownerTab`;
  - `'asks for the focus when the worker refused it'`: `locks: null`, claim answer `granted: false` with an owner, focus answer `focused: true` → a `CONNECTOR_FOCUS_TYPE` was sent and `ownerTab` is the focused tab; with `focused: false` there is no `ownerTab` and the reason is still `'another-document'`.
- [ ] **Step 3:** Run `npx vitest run test/connector/ownership.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** by design D1. `ownerIsAlive` becomes a method that returns the owner with its present window, or `null`. In `connector.ts` pass `currentTab: () => chrome.tabs.getCurrent()`. The texts of `renderSecondaryPage` stay. Correct the head comment of the file: the record can be lost and is asked for again.
- [ ] **Step 5:** Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check` and the complexity check. Expected: PASS.
- [ ] **Step 6: Browser check.** In part 4 after the first duplicate was closed:
  - a CDP session on `ownerPage`: `ServiceWorker.enable`, `ServiceWorker.stopAllWorkers`; wait until `context.serviceWorkers()` no longer lists the old worker or its `evaluate` fails, with a limit of 5 s; open a page `about:blank` and bring it to the front; open a duplicate → its `#host-guidance` contains "The existing connector tab was focused.", `chrome.tabs.getCurrent()` in the owner page has `active: true`, the duplicate has 0 ports and the owner 1;
  - `chrome.windows.create({ tabId })` from the owner page moves it; open a duplicate in the first window → the same text, and the owner's tab is active in the new window.
  - Later parts use `worker`: take the running worker again (`context.serviceWorkers()` or the next `serviceworker` event) after the stop.
- [ ] **Step 7:** Run `npm run build && npm run test:connector-browser`. Expected: exit code 0. Prove the check once: run it with the `livingOwner` query removed, see it FAIL at the new text, and put it back.
- [ ] **Step 8:** Commit: `fix(web-extension): find the owner tab again after a worker restart`.

## Task 2: The outgoing auditor (tasks.md 2.1, 2.2)

**Files:**
- Modify: `web-extension/test/connector/contract-oracle.ts`, `web-extension/test/connector/mock-port.ts`, `web-extension/test/setup.ts`, `web-extension/package.json`, tests that need `issue` or an exemption
- Create: `web-extension/test/connector/outgoing-audit.test.ts`

**Interfaces (produces):**
```ts
export type AuditKind = 'shape' | 'negotiation' | 'version' | 'request-id' | 'handle' | 'end';
export interface AuditViolation { kind: AuditKind; type: string; detail: string } // no value of the message
export class OutgoingAudit {
    readonly violations: AuditViolation[];
    posted(message: unknown): void;
    received(event: unknown): void;
    ended(): void;
    issue(kind: 'scan' | 'device' | 'connection', handle: string): void;
}
// mock-port.ts
export interface MockPortOptions { unaudited?: string } // the reason
export class MockNativePort { constructor(options?: MockPortOptions); readonly audit: OutgoingAudit }
export function takeViolations(): AuditViolation[]; // of all ports since the last call; empties the list
```

- [ ] **Step 1: Failing auditor tests.** Helper `ready(audit)` posts `hello` and gives the matching `ready`.
  - Clean: `hello`, `ready`, `start_scan`, `scan_state` started, `device_found`, `connect` by device, `connected`, `connect` by hint, correlated `error`, `send`, `sent`, `stop_scan`, stopped, `disconnect`, `disconnected`, `shutdown`, `shutdown_complete` → no violation. The same with each error code of the contract as the end of each request, and a request id used again after its terminal event.
  - One violation of the named kind for each: `start_scan` before `ready` and a second `hello` (`negotiation`); any post after `error` `incompatible_api`, after `ready` with version 2 and after `ready` for another request id (`negotiation`); `api_version` 2 and a missing one (`version`); an id that is still outstanding (`request-id`); each of `stop_scan`, `connect` by device, `disconnect`, `send` with a handle that was never issued, and `stop_scan`, `disconnect`, `send` after the handle ended (`handle`); any post after `shutdown` and after `ended()` (`end`); an extra field, a missing field, both and no connect targets, a hint of 257 bytes, non-canonical base64 and a record of 5121 bytes (`shape`).
  - Malformed events (unknown type, wrong version, a bad handle) change nothing. `JSON.stringify(audit.violations)` never contains the hint, handle or record of the message.
- [ ] **Step 2:** Add the file to `scripts.test`, run it, see it FAIL.
- [ ] **Step 3: Implement** by design D2: one small method for each rule, called in the order of the table (end, negotiation, version, shape, request id, handle); the first violation of a message is the only one reported for it. Handles are kept by kind with `live` or `ended`; device handles never end. A `hello` before `ready` goes straight to `shape`. The file stays free of imports and of syntax that Node cannot strip (no enum, no parameter properties).
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5: Wire it in.** `MockNativePort.postMessage` calls `audit.posted` first. `emit` calls `audit.received` and `disconnect` calls `audit.ended` inside the delivery and before the listeners. Every port registers itself. `test/setup.ts`: a global `afterEach` that expects `takeViolations()` to equal `[]`. Test in the new file for Review Focus 3: a violation made before `takeViolations()` is returned once and not again.
- [ ] **Step 6:** Run `npm test`. For each failure decide in this order: (a) the connector posts something that the contract forbids → a defect: stop, reproduce it with a test, fix it, and name it in the pull request; (b) the test's fake host left out an event that the real host sends → add the event; (c) the test starts in the middle of a session → `port.audit.issue(...)`; (d) the test posts no envelopes → `unaudited` with the reason. Never change a rule to make a test pass unless the contract text says so; then cite the clause in the auditor's test.
- [ ] **Step 7: The missing variants.** In `integration.test.ts` replace the loop of `'validates every captured post against the frozen contract'` by the audit and add: a connect by a remembered address; a correlated error for each request type; an incompatible `ready` and an incompatible `error`; a port loss with a `send` and a `connect` outstanding, followed by a new port. Each asserts the posted types in order; the global check does the rest.
- [ ] **Step 8:** Run `npm test` and the static checks. Expected: PASS. Commit: `test(web-extension): audit every message to the bridge`.

## Task 3: The device tool (tasks.md 3.1, 3.2, 3.3)

**Files:**
- Create: `web-extension/test/device-matrix/{tap,judge,run,fake-host}.ts`, `web-extension/test/device-matrix/{tap,judge}.test.ts`, `web-extension/test/device-matrix/README.md`
- Modify: `web-extension/tsconfig.json` (`allowImportingTsExtensions`), `web-extension/package.json` (tests, script `device-matrix`: `node test/device-matrix/run.ts`)

**Interfaces (produces):**
```ts
export interface LogEntry {
    at: number;                                   // epoch ms of the page
    port: number;                                 // 0 = no port
    dir: 'open' | 'out' | 'in' | 'end' | 'control' | 'page' | 'action';
    by: 'page' | 'chrome' | 'tap' | 'driver';
    data: unknown;                                // raw in memory, redacted in the file
}
export interface TapControls {
    closePort(): void;
    hold(): void;
    release(): void;
    replay(oldPort: number, indexes: number[], target: 'old' | 'current'): void;
}
export function installTap(runtime: { connectNative(name: string): unknown }, report: (entry: LogEntry) => void, now: () => number): TapControls;
export interface Judgement {
    violations: AuditViolation[]; crossed: number[];
    unfinished: number[];     // no terminal event, and the port lives on
    openAtEnd: number[];      // no terminal event before the port ended; not a fault
    endedTwice: number[]; repeatedSends: number[]; beforeReady: number[];
    connectWaits: { target: string; waits: number[] }[]; // from the loss or the end of the last attempt
} // numbers are indexes into the log
export function judge(entries: readonly LogEntry[]): Judgement;
export function isClean(judgement: Judgement): boolean; // all lists but crossed, openAtEnd and connectWaits are empty
export function redact(entries: readonly LogEntry[], secrets: readonly string[]): LogEntry[];
```

- [ ] **Step 1: Failing tap tests** with a small fake `runtime`: posts, events and the end pass through in order, unchanged and once; the page gets the same values by identity; `lastError` can still be read inside the end callback; each is reported once. `closePort()` calls the real `disconnect` once, then the listeners once, and reports two controls and one `end` with `by: 'tap'`. A `disconnect()` of the page reports `end` with `by: 'page'`, and Chrome's `onDisconnect` one with `by: 'chrome'`; a port gets one `end` only. `hold()` keeps three events and `release()` gives them in order. `replay(1, [i], 'old')` reaches only listeners of port 1, `'current'` only those of the last port; both are reported as controls and never as `in`. A second install in a new page starts a new log line for each message only once (Review Focus 4): installing twice on the same `runtime` leaves one wrapper.
- [ ] **Step 2: Failing judge tests.** One good log gives an empty judgement. One bad log for each field: a request without an end on a port that lives on (`unfinished`), and the same request with an `end` entry of each of the four makers (`openAtEnd`, and the judgement is clean); two terminal events; the same `record_base64` in two `send` posts, also on two ports; `connect` before `ready`; a post on an ended handle 100 ms after its end that the host refused (`crossed`), the same without an answer and the same after 300 ms (`violations`); a link lost at 0, three connects to one address at 1000, 8000 and 32000 whose errors come at 6000 and 28000 → waits 1000, 2000, 4000; with three more connects 1 s apart after `busy` answers in the second attempt the waits stay the same. Entries of `control` are no host events. `redact`: a log that holds a label, a hint, a handle, a record, an advertisement, a page text with a fingerprint and an error text with a label (Review Focus 5), all named in `secrets` → `JSON.stringify` of the result contains none of them; the same handle always gets the same alias; `judge` of the redacted log gives the same `unfinished`, `openAtEnd`, `endedTwice`, `repeatedSends`, `beforeReady` and `connectWaits`.
- [ ] **Step 3:** Add both files to `scripts.test`, run them, see them FAIL. Implement by design D3. `judge` feeds one `OutgoingAudit` for each port with `out`, `in` and `end` entries. `installTap` is self-contained: it uses nothing from outside its body, because Playwright sends its source to the page. Run them. Expected: PASS.
- [ ] **Step 4: The driver.** `run.ts <case.json> <output folder>` attaches by `connectOverCDP(process.env.VELES_BROWSER_CDP)` or starts `VELES_TEST_CHROMIUM` itself with the built `dist/`. It installs the tap by `context.addInitScript` and `context.exposeBinding`, only on `connector.html` of the extension. Commands of a case are data: `open`, `click` (selector and row), `text` (wait for a page text), `control`, `closeTab`, `newTab`, `stopWorkers`, `screenshot`, `pause` (waits for a line on stdin, for an action outside the browser), `mark` (writes an `action` entry), and three more:
  - `keepDevice` (name, optional phone row): remembers in the driver's memory the raw handle of the device that this phone connected with, or without a row the newest `device_found` of the present port;
  - `debugConnect` (device name): makes a random peer id and a new P-256 public key, calls `velesDebug.injectPeer` and then `velesDebug.connect` without waiting for it, and logs an `action` entry when that promise settles; `removeDebugPeer` removes the peer by its row's Remove button;
  - `setHint` (phone row, `windows` or `macos` shape): only while no connector page is open; opens `options.html` of the extension and changes `platformHint` of that phone in `chrome.storage.local` under `veles.trust.v1`, then closes it.
  `closeTab` and the end of the browser write an `end` entry with `by: 'driver'` for each port that has none. The page's visible texts are read five times a second and logged when they change. At the end it writes `log.jsonl` (redacted), `judgement.json` (from the raw log, with the SHA-256 of the raw log and of the three source files) and screenshots. It never writes the raw log. `--no-tap` runs the same case without the tap and logs only page texts.
- [ ] **Step 5: A local run.** `fake-host.ts` speaks Native Messaging on stdin and stdout and answers `hello`, `start_scan`, `stop_scan` and `shutdown` like the contract. The driver option `--fake-host` writes its manifest into the `NativeMessagingHosts` folder of the temporary profile, with the origin of the loaded extension. `fake-host.ts` also finds one device, answers `connect` to it never, and ends when stdin ends. Run three cases:
  - ready, search, stop, `keepDevice`, `debugConnect`, `closePort()` with the connect open, wait without a click for the page's own new `hello` and `ready`, `removeDebugPeer`, shut down. Expected: exit code 0, a clean judgement, the connect in `openAtEnd`, its promise settled once, two ports;
  - the same up to the open connect, then `closeTab`. Expected: a clean judgement, one `end`, by `page` or `driver`;
  - ready, then the button Reconnect. Expected: a clean judgement, two ports, `end` by `page`.
  `setHint` needs a paired phone: test its change of the stored record as a pure function in `judge.test.ts`, and run it on a record that the page's development hook injected. Run the first case with `--no-tap` too, without the control: the same page texts in the same order up to that point.
- [ ] **Step 6:** `README.md`: the purpose, the commands, the case format, what is redacted, and that the tool is no product code. Run `npm run build` and `npm run test:bundle`; `grep -r "device-matrix\|installTap" dist` finds nothing. Run `npm test` and the static checks. Commit: `test(web-extension): record and disturb the real bridge port`.

## Task 4: Review and frozen commit (tasks.md 4.1)

- [ ] **Step 1:** Review the branch as the apply procedure of the schema says, against this change folder. Fix and commit what it finds.
- [ ] **Step 2:** Run `node .agents/harness/verify-gate/cli.mjs run task-end`. Expected: PASS. Push. Note the commit as `<commit>`: Tasks 5 to 7 test exactly this one.

## Task 5: Windows (tasks.md 5.1 to 5.5)

**Files:** create `docs/evidence/otp07-follow-up/<commit>/{manifest.json,windows.md,windows/…}` and `docs/evidence/otp07-follow-up/ledger.md` with all lines at `NOT RUN`.

- [ ] **Step 1: Before the devices.** Load the skill `homepc:homepc`. Read the memory note "Shared home devices" and look with `ListAgents` for other threads that use them; ask those first. `homepc ensure`, `homepc lease start`. Write down the state to restore: Bluetooth, adapter, sharing and pairings of both phones, notification listener, registry key of the host.
- [ ] **Step 2: Setup.** Windows host: the CI artifact `native-host-windows` holds only the default origin, so build the same source on the PC or here with `VELES_ALLOWED_ORIGINS` set to the id of the unpacked test extension. Record both facts and the hash. Extension: development channel from `<commit>`. Phones: compare the signer of the installed app with a debug build of `<commit>`; same signer → `adb install -r`; another signer → keep the installed app when its code equals the commit, else stop and ask. Register the host for the current user, start Chrome for Testing from an interactive scheduled task with a new profile and a loopback debugging port, open a tunnel, pair both phones through the page.
  The manifest gets: commit, hashes of extension, host, tool files and app, extension id, Chrome, Windows build, adapter and driver, account kind (administrator or not), phone models, and how actions are driven.
- [ ] **Step 3: The tap changes nothing.** Connect both phones, send one synthetic code from each, disconnect; once with `--no-tap`, once with the tap. Pass: a clean judgement, the same page texts in the same order, and the phones' `transport_events` have the same kinds in the same order.
- [ ] **Step 4: F2 errors.** For each row record page text, `code`, `recoverability` and `stage` from the log, and which phone was affected.
  - No host: registry key renamed; open the page → "Native bridge not installed"; put it back, choose Retry → ready.
  - No common version: a test build of the extension whose `SUPPORTED_API_VERSIONS` is `[2]`, made in a scratch copy and never committed, against the same host → "Update required", host exit code 3, no Bluetooth request in the log. The auditor's one `shape` violation (`api_versions`) is expected here and named in the row.
  - Radio off with the Windows radio API, during a search and with two links → "Turn Bluetooth on…"; on again → both phones return without a click; a search is started by the page or by the user again.
  - No adapter: disable the Bluetooth device with `Disable-PnpDevice`; when the result asks for a reboot, `Enable-PnpDevice` at once, check that the radio works, and set the row to `NOT RUN`. Else open a search, record stage `no_adapter`, enable it, and see the recovery.
  - Service held: run a copy of `w10-exclusive-process-v4.ps1` with its helper against phone A while phone A is disconnected; Connect on A → the classified failure on A's row; B keeps its link and its codes; release the holder, Connect → connected. Label: service access denied, not a privacy setting.
- [ ] **Step 5: F3 closing.** For each of the five endings, twice. Start the phones' traces (`docs/otp-19-multi-peer.md`, "Runbook") and measure each phone's clock offset by `adb shell date +%s%3N` between two local readings, five times, taking the shortest; again at the end. The computer that runs Chrome is measured in the same way.
  State: both phones connected, one code from each, a search running so that the scan is on, phone A's old device known to the host. Make it in this order: (a) A was found by a search on this port: `keepDevice`; (b) A's sharing off and on; (c) wait until A is connected at its new address, both phones have sent a code, and a search for a new pairing runs; (d) `debugConnect` on the kept device; the log shows the `connect` without an end; (e) the ending, at once, at the latest 15 s after (d). If two links or the open connect are missing at (e), the attempt is not valid: keep its log, name the reason, repeat. `removeDebugPeer` after each run, because a remembered phone without an address starts a search.
  Start the observer of the host process before the ending: a PowerShell script that opens the process handle, waits for the exit and writes its time and exit code.
  Repeat the button Reconnect once more on its own, with both phones connected: `end` by `page`, a new `hello`, both phones return.
  Endings: (1) tap control `closePort()`; (2) `closeTab`; (3) browser closed by `CloseMainWindow` on its window; (4) the button "Shut down"; (5) `Stop-Process -Force` on the host.
  Pass: (1), (5) the open requests are in `openAtEnd` with no answer of the host, the promise of the made-up connect settles once, the page starts a new host by itself without a click, with a new `hello` and new handles, and both phones return; the exactly-once `port_closed` outcome points to `integration.test.ts` 'synthesizes exactly one port_closed for each pending request on port death' and `port.test.ts` 'synthesizes exactly one port_closed per pending request and ignores repeat disconnects', labelled as simulated; (4) the host's own errors for the open requests come before `shutdown_complete`, which is its last message, exit code 0; (2), (3) after opening again a new `hello`, new handles, no old request; all: the host process ended, both phones report each link ended, and no `send` is repeated. Write the measured times with their bounds.
- [ ] **Step 6: F4 loss.** B stays connected and gets a code in each row.
  - Stop phone A's app: at most three attempts with waits of about 1, 2 and 4 s (`connectWaits`), then a search; start sharing again → A connected by the authenticated try.
  - Kill the host: a new port without a click, `hello` and `ready` before the first connect, the first connect about 5 s after `ready`; both phones return.
  - Kill the host while A's recovery is scheduled, and once while its connect is open (A's app stopped): the new port gets `hello` first and only connects of its own new cycle, at most three for A. Name beside it the unit test `'drops the wait with its port'` of `remembered-phones.test.ts`.
  - Stale address: A's sharing off and on while the page is closed; open the page → the old address fails, the search finds A, the stored address changes only after the authentication.
  - Unusable address: page closed, `setHint` with a macOS-shaped address for A, open the page → a classified error, then the search. Restore nothing by hand: the authenticated connect replaces it.
  - Another phone fails meanwhile: both phones' sharing off, on again only for B → B returns while A is still tried.
  - Disconnect on A's row, "Shut down", and the closed tab: no connect for 60 s afterwards.
  - Ambiguous address: line `REUSED` with the link to `docs/evidence/reconnect-recovery/a5cd33e/`.
- [ ] **Step 7: F5 late events.** Both phones connected. Record events of port 1 (`scan_state`, `device_found`, `connected`, `sent`, `message`, `disconnected` and a correlated `error`), `closePort()`, wait until the page has opened port 2 by itself and both phones are connected on it. While each phone sends a code every 2 s: `replay(1, all, 'old')`. Pass: no page text changes because of it, no post follows from it, both phones' codes arrive at the right row, and the judgement is clean. Then once `replay(1, [message], 'current')`. Pass: the port closes, the page shows the protocol failure and opens no port by itself for 60 s; Reconnect gives a new `hello`, new handles and both phones; no code of one phone appears under the other. Write in the ledger that the events are real and their late delivery is injected.
- [ ] **Step 8: F6 toolbar.** Pin the action. Click its real button through UI Automation (`InvokePattern`) or, when Chrome does not offer it, by `SendInput` at its place, from a script in the interactive session. Log for each row: number of connector tabs, number of `veles-native-host` processes, the foreground window and its active tab.
  Rows: no page open; page open in the background; five clicks within 1 s with no page and with a page; after `stopWorkers`; owner moved to a second window; the tab duplicated with Chrome's "Duplicate"; browser closed and opened with "Restore pages", with one and with two connector tabs. Pass: one owner, one host process, the owner's tab in front in its window; an extra tab says that the connector is open in another tab.
- [ ] **Step 9:** Write `windows.md` and the Windows lines of the ledger, also failures and attempts that were repeated. Check all files for private data. Commit: `docs(evidence): connector matrix on Windows for #127`.

## Task 6: macOS, everything but the permission (tasks.md 6.1, 6.3, 6.4)

- [ ] **Step 1: Setup.** `homepc --host mac status`; when the Mac is away, record `waiting` and ask as `task-run` says. `homepc --host mac lease start`. Read `.agents/rules/native-bridge-test-app-tcc.md`. Build the host with the origin of the test extension and pack it with `native-bridge/host/scripts/macos-test-bundle.sh` in the logged-in session; compare the designated requirement with the recorded one; on a difference stop and ask. Chrome for Testing with a new profile whose own `NativeMessagingHosts` holds the manifest. Pair both phones. The page must show a search without a permission prompt; a prompt is the owner's.
- [ ] **Step 2:** Task 5 Step 3.
- [ ] **Step 3: F2.** No host, no common version, radio off and on. Turn Bluetooth off and on in the logged-in session with the power setter that the probe of 2026-12-26 found, and read the state with `system_profiler SPBluetoothDataType`. No adapter and service held: `EXCEPTION` with the owner's words of 2026-12-26.
- [ ] **Step 4: F3.** As on Windows, with a `kqueue` `NOTE_EXIT` observer; browser closed by `osascript` quit; host killed by `kill -9`. The rows say that macOS gives no exit code here.
- [ ] **Step 5: F4 and F5** as on Windows; the unusable address is a Windows-shaped one.
- [ ] **Step 6: F6** with a real click through Accessibility (`System Events`), else `CGEventPost` at the button's place. The same rows.
- [ ] **Step 7:** Write `macos.md` and the ledger lines, check for private data, commit: `docs(evidence): connector matrix on macOS for #127`.

## Task 7: The macOS permission (tasks.md 6.2)

- [ ] **Step 1:** Both phones paired and one connected. Write down the id of the extension, the profile path and the list of phones.
- [ ] **Step 2:** Turn the switch `VelesOtpDebug` off with a script through Accessibility; read it back and take a screenshot of that row only. When macOS asks to quit the app, choose the answer that keeps the setting. A password prompt: ask the owner.
- [ ] **Step 3:** Choose Retry or Connect. Pass: title "Allow Bluetooth access on this Mac" and exactly the text of `page-text.ts`: "macOS blocked Bluetooth access for the Veles Native Bridge. In System Settings > Privacy & Security > Bluetooth, allow Bluetooth access for the Veles Native Bridge on this Mac, then choose Retry."; stage `access_denied`; a screenshot. Reconnect the bridge on the same Mac: the text comes back or stays, and it does not go before a success.
- [ ] **Step 4:** Turn the switch on, read it back, choose Retry. Pass: search, find and connect work, the text is gone, and the id, the profile and the phones are the same as in Step 1. Do Steps 2 to 4 once more while a search runs and once while a phone is connected.
- [ ] **Step 5:** Ledger lines. The clearing by a known non-Mac phone or bridge points to the unit tests in `connector-app.test.ts` and `view-model.test.ts` and has the result `SIMULATED`. The name of the identity is `VelesOtpDebug`; nothing is claimed for a release identity. Commit: `docs(evidence): macOS Bluetooth permission run for #127`.

## Task 8: Ledger, adjudication, closing (tasks.md 7.1, 7.2, 7.3)

- [ ] **Step 1:** Compare the ledger with issue #127 line by line: every checkbox has a line for each platform or for "both", with a result of design D5. A `NOT RUN` without an owner's exception is asked for in the thread, one question for all of them.
- [ ] **Step 2:** `SHA256SUMS` for the folder; `sha256sum -c` passes. Search all files for serial numbers, addresses, 16-digit hex handles, installation ids, account and phone names.
- [ ] **Step 3: Adjudication.** Start a new agent on the review model that ran no case. Give it the evidence folder, the ledger, the text of #127, the design, `judge.ts` and `contract-oracle.ts`. It repeats `judge` on each redacted log, compares times and page texts with each claim, and writes `adjudication.md`: for each line confirmed, not confirmed or not checkable, with the reason. Change the ledger or repeat the run where it does not confirm. Keep its text as it wrote it.
- [ ] **Step 4: Documents.** `docs/otp-07-connector.md`: the handoff section and "Remaining review follow-ups" get what was resolved, the link to the ledger and what is still not shown; the ownership text names the worker's question; older results stay as they are. The OTP-07 paragraph of the RFC gets one dated sentence with the link. Run `node .agents/harness/verify-gate/cli.mjs run turn-end`. Commit: `docs: resolve the deferred connector verification`.
- [ ] **Step 5: Restore.** Both computers: Bluetooth on, adapter on, the switch on, host registration, scheduled tasks, test profile and test folder removed. Both phones: test pairings removed, the state of Task 5 Step 1. `homepc session end` and `homepc --host mac session end`, after the check for other threads.
- [ ] **Step 6: Issues.** After the pull request exists, one comment each on #88, #102 and #125 with the link to the ledger and the lines that concern it. Write no field, label or assignee. The pull request body has `Closes raidenyn/veles-android#127`, what ran on which device, and the exceptions.
