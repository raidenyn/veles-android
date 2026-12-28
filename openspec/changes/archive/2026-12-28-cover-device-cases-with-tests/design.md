## Context

`web-extension/test/device-matrix/cases/` holds 45 cases with 76 checks. `docs/device-runs.md` says that no case is automated. The unit tests already have a session harness with test phones and an injected clock, the native host has a fake Bluetooth backend, and `docs/evidence/` holds logs of real runs with order, times and errors. `brainstorm.md` has the assumptions and their probes; the probes are in `probes/`.

CI runs `npm test` (Node 22), `npm run test:browser` with the Chromium of Playwright (145), and `cargo test` of the host on Linux, Windows and macOS.

## Goals / Non-Goals

**Goals:**
- Every check of every case has a row: tests, a device reason, or the mark for Android.
- The missing tests of the extension and the native host exist, run in CI and replay recorded runs where a record exists.
- The cases that need no device are known, and the list cannot go stale.

**Non-Goals:**
- Android behaviour, fixes for the known faults #267 and #268, and changes to product code.
- A way to choose the affected cases of a task from the table (#264).
- Putting `scripts/test-connector-browser.mjs` into CI.

## Decisions

### D1: The table

`web-extension/test/device-matrix/coverage.json` is an object with one key per case and one array entry per check, in the order of the case file:

```json
{
  "kill-host": [
    {
      "check": "after a killed host the new port connects both phones and both deliver",
      "tests": [{ "file": "web-extension/scripts/test-host-browser.mjs", "name": "a killed host is replaced and both phones sign in" }],
      "device": "the system must end the links of a killed process before the phones can connect again"
    }
  ]
}
```

- `check` is the text of the case file, word for word. `file` is relative to the repository root. `name` is the text in the file: the title of a unit test, the name of a Rust function, or the text after `ok: ` of a browser script. For a parametrised test it is the fixed part.
- `device` is the reason why only a real device can show the rest. `android` is a short note for a check that the Android task covers. `fault` is the number of the open issue.
- A row needs `tests`, `device` or `android`. A case is automated when every row has `tests` and none has `device`, `android` or `fault`.

`coverage.ts` has pure functions that take the table, the cases, a file reader and the documentation, and return a list of problems. `coverage.test.ts` runs them on the repository and on made-up tables. `docs/device-runs.md` lists the automated cases, one per line between two HTML comments, in alphabetical order. The site does not publish this page, so the comments do no harm to MDX.

The extension's `ci-paths` in `.github/components.json` get `docs/device-runs.md`, `docs/evidence/` and `native-bridge/host/tests/`, and those of the native host get `docs/evidence/`, so that a change of a file which the check or a replay reads runs them.

### D2: What counts as covered

A check is covered when the code that produces its result runs in the test. A recording or simulation replaces the radio, the system, Chrome's native messaging on Windows and macOS, and the phone's app. What these must do themselves is a `device` reason. To connect and to deliver a code is part of nearly every case; `delivery` is the case about it and stays on devices. So a case that only adds logic of the page, the host's core or the browser to it has no device reason.

### D3: Rows

R is a new replay test of the extension (D4), H a new test of the native host (D6), B a new browser test (D5), X an existing test. The implementation writes the exact names into the table. When it finds that a test does not show a check, the row gets another test or a device reason, and the case leaves the list.

**Automated (21)**

| Case | Check: tests |
|---|---|
| after-disconnect | 1: R `273add6/windows/f4/disconnect`, X remembered-phones "holds back a phone the user disconnected" |
| after-shutdown | 1: R `273add6/windows/f4/shutdown`, X connector-app "shuts down explicitly and does not auto-reconnect" |
| after-tab-closed | 1: X connector-app "cancels a scheduled reconnect on tab close", B the host ends with the page |
| browser-reopened | 1, 2: B restart |
| connect-to-absent-phone | 1, 2: R `gate-c/…/{windows,macos}/connect-to-absent-phone` |
| copy | 1: X test-history-browser "copy keeps the leading zero"; 2, 3: B copy |
| damaged-trust-store | 1: B damaged store |
| expired-code | 1: B expired code after a restart, X history "lifetime zero is not stored", "expires on the wall clock alone" |
| host-missing | 1, 2: B missing host |
| host-removed | 1, 2, 3: B removed host |
| host-replaced | 1, 2: B replaced host |
| late-events | 1, 2: R `34c2a40/macos/f5` with the old events and the old message of the record, X multi-phone "takes nothing from the old link of a phone that reconnected" |
| made-up-address | 1: R `gate-c/…/{windows,macos}/stale-address` |
| one-phone-fails | 1: R `{273add6/windows,34c2a40/macos}/f4/stop-app`: a link ends unasked, and the other phone still delivers during the tries and the search |
| page-reopened | 1: B new page |
| reconnect | 1: R `273add6/windows/reconnect`, B Retry |
| remove-phone | 1: X remove-phone "asks a connected phone to remove this computer and drops it", "closes the link that a connect in flight opens" |
| stale-address | 1, 2: R `273add6/windows/f4/stale`, `34c2a40/macos/f4/stale` |
| toolbar | 1: B toolbar |
| unusable-address | 1: R and H `…/f4/unusable` of both platforms, X host core "unresolvable_target_is_refused_before_any_backend_side_effect", and for the real parsers macos_map "unresolvable_macos_hints_are_refused_before_any_adapter_submission" and winrt_map "malformed_hints_are_refused"; 2: R |
| worker-restarted | 1: B stopped worker |

**Tests and a device reason (16)**

| Case | Tests | Only a real device |
|---|---|---|
| ambiguous-address | 1: R, H `gate-c/…/windows/ambiguous-address` | Windows must report one device for two addresses |
| close-browser | 1: B, H end of input releases both links | the system must end the links |
| close-host-killed | 1, 3: B, R `273add6/windows/close/killhost-1`; fault #268 | 2: the system must end the links of a killed process |
| close-port | 1, 3: R, H `273add6/windows/close/closeport-2` | 2: as close-browser |
| close-shutdown | 2, 3: R; 1: R, H `273add6/windows/close/shutdown-1` | 1: as close-browser |
| close-tab | 1: B, H; 2: B | 1: as close-browser |
| kill-host | 1: R `273add6/windows/f4/kill-host`, `34c2a40/macos/f4/kill-host`, B | the links of a killed process must end before the phones can connect |
| kill-open | 1, 2, 3: R, H `34c2a40/windows/f4/kill-open` | 2: the same; 3: as stop-app |
| kill-scheduled | 1, 2, 3: R, H `34c2a40/windows/f4/kill-scheduled` | 3: as stop-app |
| other-fails | 1: R `273add6/windows/f4/other-fails`; fault #267 | none |
| radio-links | 1, 2: R, H `34c2a40/{windows,macos}/radio-off-links` | 2: the system must accept links after the radio returns |
| radio-links-long | 1, 2: R, H `34c2a40/macos/radio-off-links-160s` | 1: the same, after a long time |
| radio-pull | 1: R `34c2a40/windows/radio-off-links`, codes in the pull | the same |
| radio-search | 1: R, H `34c2a40/{windows,macos}/radio-off-search` | the system must scan again after the radio returns |
| radio-search-panel | 1: R `34c2a40/windows/radio-off-search` with the panel | the same |
| service-held | 1, 2: R, H `273add6/windows/service-held` | another program must hold the service |

**Only a device or Android (8)**

| Case | Row |
|---|---|
| delivery | tests X multi-phone "takes a code of each phone at the same time"; device: the radio and the phone's app |
| pair-phones | tests X pairing-app "shows the new phone and connects to it on the same device"; device: the phone's pairing screen |
| pull | tests X pull "full session pulls once at open"; android: the phone keeps codes while no computer is connected |
| stop-app | tests R `{273add6/windows,34c2a40/macos}/f4/stop-app`; 1 android: the end of the link; 2 device: a new address after the app starts |
| force-stop, locked-default-policy, permission-revoked, process-ended | android |

### D4: Replay in the extension

`web-extension/test/connector/recorded-host.ts` starts from `probes/recorded-host.ts`. `RecordedRun.start(record, options)` reads the log and starts the page with two remembered phones at the first two addresses that the page asks for in the record. A record with only one such address leaves the second phone without an address, unless the test gives one.

- **Requests:** `hello`, `connect`, `start_scan`, `stop_scan`, `disconnect` and `shutdown` get the next recorded answer for the same port, type and target, after the recorded delay. A recorded request without an answer fails the test, unless the test says that it stays open. One without a record fails the test with the record, the request and the time.
- **Without a request:** link ends, scan errors and port ends come at their recorded time. Found devices come at the recorded delay after the start of their scan.
- **Phones:** the harness's test phones answer the handshake and the pull at once. `phoneAt` says which phone answers at an address that a search found. A test sends codes itself; it must do so in a run longer than 180 s, as the page ends a session that is idle that long.
- **User:** the logs do not say what was clicked. The test calls `handleAction` at the time of the recorded request that followed.
- **Clock:** `until(time)` steps from one timer or event to the next. `SessionClock` gets the getter `nextDue` for that.

The tests compare with the record where the page of today should do the same: the number of connects per address, the saved address, what the page shows, and that nothing is posted in the quiet time at the end. They are in three files, so that they run in parallel: `recorded-addresses.test.ts`, `recorded-endings.test.ts`, `recorded-radio.test.ts`. `recorded-host.test.ts` tests the replay itself with a small made-up record.

### D5: Browser with a simulated host

`web-extension/test/host-browser/simulated-host.ts` starts from the probe. It speaks Native Messaging on its standard input and output, plays phones that sign in with `PhoneSide`, and connects to a Unix socket of the test script. There it reports its start with its process id, each request type and each sign-in, and it gets its setup and commands. `scripts/test-host-browser.mjs` builds it with Vite (already a dependency), since Node 22 of CI does not load TypeScript.

The script has four parts, each with its own profile and socket, all started together:

1. **Registration:** missing host is named; Retry connects after the registration; a removed registration leaves the running host and its links alone; a new page names the missing host; the restored registration works.
2. **Host:** a replaced host does not disturb the running one; the next port gets the new one, told apart by its version text; a killed host is replaced and both phones sign in and deliver; Retry opens a new port.
3. **Page and browser:** the host ends with the page; a new page connects both phones and shows a code posted meanwhile; the host ends with the browser; a new browser connects both and shows a code posted meanwhile; an expired code is not shown.
4. **Toolbar, worker, copy, store:** toolbar twice and one page; stopped worker, toolbar and still one page that takes a code; automatic copy of a pushed code; a refused copy says so and leaves the clipboard; a damaged store is named (that no phone is then connected needs an injected clock, so a unit test shows it).

Rules for the script:
- It waits for a report of the host or a state of the page, each with a bound and a name. It has no fixed wait. To show that something does not happen, it first waits for a later state that proves the page is done: after the toolbar for the end of the launcher's work, after a removed registration for a code that the running host delivers.
- After a restart it waits for a host that started later, never for the latest in the list. The probe made this mistake.
- The toolbar is pressed with `chrome.action.onClicked.dispatch({})` in the worker, through a DevTools session of the browser that attaches to the worker's target. Playwright's own `worker.evaluate` fails for good after Chrome restarted the worker; the DevTools way passed in six of six runs in Chromium 145 and 159 (`probes/host-browser-worker.mjs`).
- A press is done when the connector's tab is active again. A blank tab is put in front before each press, so that the second press has its own proof. After both the script counts the connector tabs.
- A stopped worker is started by a second connector page, which shows that the first was focused and is closed. Then the toolbar is pressed, the tabs are counted and a code is pushed.
- The recent codes are in session storage, which ends with the browser. What could show an expired code after a restart is the next pull. So the simulated phone offers the old code again with a remaining lifetime of 0 s, together with a live code; the page must show only the live one. Nothing waits for an expiry.

`test:browser` in `package.json` runs the script after the two present ones.

### D6: Replay in the native host

`native-bridge/host/tests/recorded_runs.rs` starts from the probe. For each port of a record it makes a `Rig`, feeds the recorded requests with zero bytes of the recorded size, moves the clock by the recorded times and turns recorded results into backend events: `connected`, `connect_failed`, `scan_failed`, a lost link, a received message. What the core decides itself is never injected, only compared: `busy`, `unsupported_target`, `internal/shutdown`, the order of a shutdown, and the events after a request to disconnect.

It compares type, code, stage, status and request of all events. Answers to different requests less than 20 ms apart in the record may change places. At the end of a port by a kill or a closed page the test ends the input and checks that every open link and scan was given to the backend for release.

The page's request for an address of the other platform is refused by the platform code, which the fake backend stands for with its unresolvable address.

### D7: Proof

After the tests pass, product code is broken on purpose, once per kind, and put back: the page keeps an address after three failed tries (replay), the launcher always opens a tab (browser), the core does not release links at the end of input (host). The failing test and its message are recorded in `evidence.md` of this change.

## Risks / Trade-offs

- [A recorded run fixes today's timing, and a wanted change of a delay fails many replays] → requests may come at another time; only a different number of requests fails, and the message names the record.
- [The table claims more than its tests show] → D2 is strict about systems and phones, the review reads the rows, and the rule for the contract with real devices applies to automated cases too.
- [The browser script is slower on CI] → parts run at the same time and wait for states; the bound of a wait is 30 s. If four browsers are too much for the runner, two run at a time.
- [The Android task merges first and creates the table] → its rows are taken over in the format of D1.
- [A case is changed by another task meanwhile] → the check fails on the merge and names it.
