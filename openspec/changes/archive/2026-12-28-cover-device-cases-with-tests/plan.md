Planning: detailed

# Device case coverage: implementation plan

**Goal:** Cover the checks of the device cases that need no device with tests that run in CI, and keep a checked table of what is covered.

**Architecture:** Recorded logs of real runs drive the current page (Vitest, injected clock) and the host core (Rust, fake backend). A browser script starts Chromium with a simulated host process. A JSON table beside the cases names the tests, and a unit test compares it with the cases, the files and `docs/device-runs.md`.

**Tech Stack:** TypeScript, Vitest, Playwright-core, Vite, Rust. No new dependency.

**Spec:** `specs/device-case-coverage/spec.md` and `design.md` (D1 to D7) in this folder. Read them first. The working probes are in `probes/`; they are a starting point and need splitting, types and names.

## Global constraints

- `W` is `web-extension`, `C` is `web-extension/test/connector`, `T` is `web-extension/test/device-matrix`. One unit test runs from `W` with `npx vitest run <path>`.
- Setup once: `./gradlew rustWasm`, then in `W` `npm ci --ignore-scripts` and `npm run build`.
- Unit tests never sleep and never read the wall clock. Browser waits are for a state, with a bound and a name.
- A new function scores at most 15: `python3 -I verify/complexity/cli.py show <files>`.
- No product code changes, except the breaks of Task 9, which are put back. If a replay shows a fault of the product, do not adjust the test to it: look whether #267 or #268 describes it, else file an issue, give the row `fault`, and list it in the pull request.
- No edit in `docs/evidence/`, `.agents/harness/` or `openspec/schemas/superspec/`. No code or key of a real phone, no address, account name or personal path.
- Every new test file goes into `scripts.test` of `W/package.json` in the task that creates it.
- Commit after each task: `type(scope): description`; read `.agents/hooked-rules/repo-commit-types.md` first. Run the format check before each commit.

## Order and intermediate states

Task 1 is the base of Tasks 2 to 4. Task 5 (host) and Tasks 6 and 7 (browser) stand alone. Task 8 needs the names of all tests and comes after them. Nothing uses the new files before Task 8, so every state passes CI. Until Task 8, `docs/device-runs.md` says that no case is automated, which stays right.

## Review focus

1. A replay that passes although nothing was replayed: each test compares a number of requests that is not zero, and `until` reaches the end of the record.
2. A browser wait that is already true before the action, such as a host that signed in earlier: count hosts before the action (D5).
3. A row that names a test which does not show the check.
4. A Rust replay that injects what it compares (D6).

---

## Task 1: Recorded host (task 1.1)

**Files:** create `C/recorded-host.ts`, `C/recorded-host.test.ts`; modify `C/session-harness.ts`, `W/package.json`.

**Interface used by Tasks 2 to 4:**

```ts
interface ReplayOptions extends AppFixtureOptions {
    phoneAt?: Record<string, number>; // address of the record -> 0 or 1
    pull?: (phone: number, link: number) => Uint8Array; // body of the answer to a pull
}
class RecordedRun {
    static start(record: string, options?: ReplayOptions): Promise<RecordedRun>; // folder below docs/evidence
    static play(name: string, lines: Line[], options?: ReplayOptions): Promise<RecordedRun>; // made-up records
    readonly fixture: AppFixture;
    readonly links: Map<string, Link>; // by handle; Link.send(type, body) sends a record of the phone
    time(fields: object, nth?: number, dir?: 'in' | 'out'): number; // recorded time, throws when absent
    recorded(fields: object): number; // how many posts of the page the record has
    posts(type?: string): Message[]; // what the page posted now, all ports
    readonly delivered: { port: number; message: Message }[]; // what the page was sent, to send it again
    until(time: number): Promise<void>;
    readonly end: number;
}
function handleOf(alias: string): string; // 'connection-3' -> 'c000000000000003'
```

- [ ] **Step 1:** Add to `SessionClock` and use it in no other test:

  ```ts
  /** When the next timer is due; `Infinity` without one. */
  get nextDue(): number {
      return Math.min(...[...this.tasks.values()].map((task) => task.due));
  }
  ```
- [ ] **Step 2:** Write `recorded-host.test.ts` with made-up lines (`{at, port, dir, by, data}`: one `open`, `hello` and `ready`, two connects). Tests: "answers a request after the recorded delay, also when it comes later"; "leaves a request open that the record did not answer"; "fails for a request that the record does not have" (expects the name, `connect address-1` and the time in the message); "ends a link and a port at the recorded time"; "gives a second port its own answers"; "leaves the quiet end without a post". Run: they fail, since the module does not exist.
- [ ] **Step 3:** Move `probes/recorded-host.ts` to `C/recorded-host.ts`. Split `start` into `start` (reads the file) and `play` (takes lines). Export `handleOf` and the types. An error in `answer` must reject the `until` that is running; keep it a throw inside `readPosts`, as in the probe. `start` takes the first two defined addresses of the page's connects as the phones' addresses, unless the options give them; `hint: undefined` counts as given (the probe also takes `undefined` from the record). Lines of `dir: 'control'` or `'action'` are ignored; `end` by `tap` or `chrome` ends the port, `end` by `page` does not.
- [ ] **Step 4:** Run the test, `npm run typecheck`, `npm run lint` and the complexity check. All pass. Commit `test(web-extension): replay recorded host runs`.

## Task 2: Addresses (task 1.2)

**Files:** create `C/recorded-addresses.test.ts`; modify `W/package.json`.

- [ ] **Step 1:** Write the tests, one `describe` per case, titles `<case>: <what>`. The constant `GATE_C` holds the long folder name. The expected address is the record's, not a made-up one. Example, for both platforms with `it.each`:

  ```ts
  it.each(['273add6/windows', '34c2a40/macos'])('stale-address: keeps the address while the tries fail, then stores the new one (%s)', async (build) => {
      const run = await RecordedRun.start(`otp07-follow-up/${build}/f4/stale`, { phoneAt: { 'address-3': 0 } });
      await run.until(run.time({ type: 'start_scan' }) - 1);
      expect(await savedHint(run.fixture)).toBe('address-1');
      await run.until(run.time({ type: 'disconnect' }));
      expect(await savedHint(run.fixture)).toBe('address-3');
      expect(run.posts('connect')).toHaveLength(run.recorded({ type: 'connect' }));
  });
  ```

  When the page drops the address at the third failure, a few milliseconds before the search, take the time of the third connect instead.
- [ ] **Step 2:** The other cases:

  | Case | Record | User and phones | Expect |
  |---|---|---|---|
  | made-up-address | gate-c `{windows,macos}/stale-address` | `phoneAt` address-3: 0 | three tries, one search, address-3 stored, both phones connected |
  | unusable-address | `{273add6/windows,34c2a40/macos}/f4/unusable` | address-3: 0 | the page's failure after `unsupported_target`, then a search and address-3 stored |
  | ambiguous-address | gate-c `windows/ambiguous-address` | `hint` and `extraHints` address-1; `phoneAt` address-1: 0, address-2: 1 | the link that proves the other phone is closed; 17 connects; phone 1 stored with address-2 |
  | service-held | `273add6/windows/service-held` | `close_search` at `stop_scan`, `connect_phone` at the user's connects | the row names the occupied link; after the last recorded connect both phones are connected |
  | connect-to-absent-phone | gate-c `{windows,macos}/connect-to-absent-phone` | Windows: `disconnect` of connection-1, address-3: 0. macOS: `disconnect` of connection-2, address-3: 0, address-4: 0. Both: `connect_phone` of phone 0 at the first `connect` after the disconnect | the row has the bridge's failure; the other phone stays connected |
  | one-phone-fails | `{273add6/windows,34c2a40/macos}/f4/stop-app` | address-3: 0; connection-2 sends a code during the tries and one during the search | both codes are shown at once, and phone 1 stays connected without a new `connect` |
- [ ] **Step 3:** Run them. A failure is one of three: a click that the test does not make (read the log around the time in the message), a wrong `phoneAt`, or a fault of the page. Find out which before changing anything. Commit.

## Task 3: Endings (task 1.3)

**Files:** create `C/recorded-endings.test.ts`; modify `W/package.json`.

- [ ] **Step 1:** Start from `probes/recorded-stop-app.test.ts`. A run longer than 180 s needs a code of each phone, sent with `run.links.get(handle).send(RecordType.PUSH_EVENT, …)`, since the page ends an idle session.
- [ ] **Step 2:** The cases:

  | Case | Record | Expect |
  |---|---|---|
  | after-disconnect | `273add6/windows/f4/disconnect` | no `connect` from the user's disconnect to the end, over 60 s |
  | after-shutdown | `273add6/windows/f4/shutdown` | no post after `shutdown_complete`, no second port, Reconnect offered |
  | close-shutdown | `273add6/windows/close/shutdown-1` | nothing before Retry; on port 2 both phones connect |
  | stop-app | `{273add6/windows,34c2a40/macos}/f4/stop-app` | the new address stored, both codes shown |
  | other-fails | `273add6/windows/f4/other-fails` | the other phone's session stays while the first one fails |
  | kill-host | `273add6/windows/f4/kill-host` (one phone starts without an address: `phoneAt` address-2: 0, with `hint: undefined` for phone 0 and address-1 for phone 1), `34c2a40/macos/f4/kill-host` | the page names the ended bridge, opens port 2 after 1 s, both phones connect |
  | kill-open | `34c2a40/windows/f4/kill-open` | the connect that was open is not repeated on port 1; port 2 connects the other phone, later the stopped one |
  | kill-scheduled | `34c2a40/windows/f4/kill-scheduled` | no connect on port 1 after its end; port 2 as above |
  | close-host-killed | `273add6/windows/close/killhost-1` | port 2 connects both phones |
  | close-port | `273add6/windows/close/closeport-2` | no post on the closed port; port 2 connects both phones |
  | reconnect | `273add6/windows/reconnect` | Retry opens port 2, both phones connect, no third connect of a phone |
  | late-events | `34c2a40/macos/f5` | the lines `control: replay` name the events of port 1 that were sent again: sent after its end through port 1, they change neither the rows nor the codes. The one message of port 1 that comes through port 2 makes the page end port 2, as recorded; Retry then opens port 3 and both phones connect. For check 2 a phone sends a code through port 1 in the turn in which the port ends, and the test sends the same message again after the end: no failure on the page, and the code is shown once after the pull on port 2, which carries it too |

  Some records have a connect to a made-up peer that the device tool added (`debugConnect`, a `connect` with `device_handle` that no click explains). Make it with `controller.connect({ deviceHandle })` of the fixture at its recorded time, and stop its record from being missed. If that disturbs the page, end the replay before it and use for the rest another record of the same ending in `34c2a40/` or `03ad714/`.
- [ ] **Step 3:** Run, find the reason of each failure as in Task 2, commit.

## Task 4: Bluetooth off and on (task 1.4)

**Files:** create `C/recorded-radio.test.ts`; modify `W/package.json`.

- [ ] **Step 1:** Cases: radio-links with `34c2a40/{windows,macos}/radio-off-links` (the page asks for Bluetooth while it is off; both phones connected at the end; number of connects as recorded); radio-links-long with `34c2a40/macos/radio-off-links-160s` (the same after the long time, then Retry opens port 2); radio-search with `34c2a40/{windows,macos}/radio-off-search` (`open_pairing` at the first `start_scan`; after the return a new search starts and lists phones); radio-search-panel with the same Windows record (the panel stays open and usable, then `close_pairing` closes it); radio-pull with `34c2a40/windows/radio-off-links` and `pull` giving a code on the second link of each phone (both codes shown).
- [ ] **Step 2:** Run, find the reason of each failure as in Task 2. All four files together stay under 20 s. Run `npm test`. Commit.

## Task 5: Native host (tasks 2.1, 2.2)

**Files:** create `native-bridge/host/tests/recorded_runs.rs`.

- [ ] **Step 1:** Start from `probes/recorded_runs.rs`. Split `replay` into: reading the lines; `Translator` with the maps from aliases to handles and tokens; `request` (record alias to live handle, zero bytes of the recorded size, the refused address as the fake backend's unresolvable `#…` hint); `result` (one recorded event to backend events). Each function scores at most 15.
- [ ] **Step 2:** In `result`, a scan that ends by itself with an error is `ScanEnded { failure: Some(…) }` followed by `ScanReleased`, not `ScanFailed`: the probe lost one event there. A `stopped` without a request and without an error before it, as in `34c2a40/windows/radio-off-search`, is `ScanEnded { failure: None }` followed by `ScanReleased`. The `stopped` that a shutdown causes (`close/shutdown-1`) comes from the core and is only compared. `busy`, `unsupported_target`, `internal`, `negotiation` and the correlated `disconnected` inject no answer; the last only releases the link.
- [ ] **Step 3:** Compare with a function that gives a readable difference with record, port and position. Answers to different requests less than 20 ms apart in the record may change places. Test this function with two short lists: one with such a change, one with a real difference.
- [ ] **Step 4:** One test per record, named after the case: `ambiguous_address_answers_busy_as_recorded`, `service_held_…`, `unusable_address_…` (Windows and macOS), `radio_off_with_links_…` (Windows, macOS), `radio_off_for_160_s_…`, `radio_off_during_a_search_…` (Windows, macOS), `shutdown_with_an_open_connect_…` (`close/shutdown-1`), `closed_port_…` (`close/closeport-2`), `killed_host_…` (`f4/kill-open`, `f4/kill-scheduled`).
- [ ] **Step 5:** At the end of each port give the core the end of the input, as the `eof_…` tests of `tests/core.rs` do, and check that each token which is connected or connecting has a `Call::Disconnect`, or that `Call::Shutdown` covers it, and each running scan likewise. Name these tests `end_of_input_releases_both_links` and `end_of_input_releases_an_open_connect`.
- [ ] **Step 6:** `cargo fmt --check`, `cargo clippy --locked --tests -- -D warnings` as the Gradle task does it, and `./gradlew bridgeHostTest`. The evidence path is built from `CARGO_MANIFEST_DIR`, so it works on Windows. Read files with `lines()`, which takes both line ends. Commit `test(native-host): replay recorded runs`.

## Task 6: Browser script, first two parts (tasks 3.1, 3.2)

**Files:** create `W/test/host-browser/simulated-host.ts`, `W/scripts/test-host-browser.mjs`, and helpers beside the first when the script grows over about 300 lines.

- [ ] **Step 1:** Move `probes/simulated-host.ts`. Fix its imports to `../../src/…`, `../delivery/…`, `../session/…`. Add commands: `push {phone, n, code}`. The setup has `name` (part of `bridge_version`), and for each phone keys, address and waiting codes. The host reads its standard input only after it got its setup.
- [ ] **Step 2:** Build the script from `probes/host-browser.mjs`: `startHostServer(socket)` with `until(name, state)`, `buildHost`, `register(profile, id, launcher)`, `unregister`, `seedPhones(page)`, `launch(profile)`. Launch like `test-browser.mjs` (`channel: 'chromium'`, `executablePath` from `VELES_TEST_CHROMIUM`), without `--no-sandbox`, since the other scripts do without it. `until` rejects with the name and the last reports of each host after 30 s. Every part closes its context, server and folder in `finally`.
- [ ] **Step 3:** Part "Registration". The page's texts: the missing host is what `connector-app.test.ts` "shows install guidance…" expects; ready is `Connector ready.`. After `unregister`, push a code through the running host and wait until the page shows it: this proves that the host still runs. Prints `ok: a missing host is named and Retry connects after the registration`, `ok: a removed registration leaves the running host alone`, `ok: a new page names the removed host, and the restored one works`.
- [ ] **Step 4:** Part "Host". Register a second launcher with the name `two`; a pushed code still comes through the first host; press `#reconnect-button` and wait for a new host and for `veles-bridge-two` in the page's bridge line. Kill the running host by its reported process id with `SIGKILL`; wait for a host that started after the kill and for both sign-ins; push a code of each phone. Prints `ok: a replaced host leaves the running one alone and serves the next port`, `ok: Retry opens a new port and both phones sign in`, `ok: a killed host is replaced and both phones sign in`.
- [ ] **Step 5:** Run with the local Chromium: `. ~/.cache/veles-cft/env.sh && node scripts/test-host-browser.mjs` where that file exists, else with `VELES_TEST_CHROMIUM`. Commit.

## Task 7: Browser script, last two parts (tasks 3.3 to 3.5)

**Files:** modify `W/scripts/test-host-browser.mjs`, `W/package.json`, `docs/ci.md`, `docs/verify.md`.

- [ ] **Step 1:** Part "Page and browser". Before closing the page, put a waiting code into the setup; the next host gives it in the pull. Close the page and wait for the end of its host; open a new page. Then the same with the context and a new launch with the same profile. For the expired code (D5): each waiting code of the setup has a lifetime; before the last start give phone 1 the old code with 0 s and a new one with 600 s, wait until the new one is shown, and check that the old one is not in the page. Prints one `ok:` line for each: host ends with the page; new page; host ends with the browser; new browser; expired code.
- [ ] **Step 2:** Part "Toolbar, worker, copy, store". Take `inWorker` and `press` from `probes/host-browser-worker.mjs`. Toolbar: put a blank tab in front, press, wait until the connector's tab is active; do the same again; then count the connector tabs: 1. Worker: stop it as `stopWorkers` in `test-connector-browser.mjs` does, open a second page of the connector, wait for its text that the first was focused, close it; put the blank tab in front, press, wait until the connector's tab is active, count the tabs: 1; push a code and wait for it. Copy: grant the clipboard permissions as `test-history-browser.mjs` does; turn automatic copy on; push a code; wait for `#copy-result` and read the clipboard. Refused copy: write `unchanged` to the clipboard, replace `navigator.clipboard.writeText` in the page with a rejecting function, press Copy, wait for the page's message, read the clipboard: `unchanged`. Damaged store: write `{ damaged: true }` to the key `veles.trust.v1`, open a new page, wait for its message, check that it has no code and that no host of this page got a `connect`. One `ok:` line each.
- [ ] **Step 3:** Set `test:browser` to the two present scripts and `node scripts/test-host-browser.mjs`. Update the lines about the browser checks in `docs/ci.md` and, if it lists them, `docs/verify.md`.
- [ ] **Step 4:** Run the script three times with Chromium 145 and with the local one. Chromium 145.0.7632.6 is at `https://storage.googleapis.com/chrome-for-testing-public/145.0.7632.6/linux64/chrome-linux64.zip`; unpack it into a new folder outside the repository. It should take less than 45 s. When runs differ, find the state that the script does not wait for; do not add a pause. Commit `test(web-extension): run the connector with a simulated host process`.

## Task 8: Table (tasks 4.1 to 4.3)

**Files:** create `T/coverage.ts`, `T/coverage.test.ts`, `T/coverage.json`; modify `docs/device-runs.md`, `T/README.md`, `.github/components.json`, `W/package.json`.

- [ ] **Step 1:** Write `coverage.test.ts` for made-up input first:

  ```ts
  interface Row { check: string; tests?: { file: string; name: string }[]; device?: string; android?: string; fault?: number }
  type Coverage = Record<string, Row[]>;
  function automatedCases(table: Coverage): string[]; // sorted
  function coverageProblems(input: {
      table: Coverage;
      cases: Record<string, string[]>; // name -> checks
      read: (file: string) => string | null; // null when the file does not exist
      listed: string[]; // from docs/device-runs.md
  }): string[];
  function listedCases(markdown: string): string[]; // between <!-- automated-cases --> and <!-- /automated-cases -->
  ```

  Tests: a case without an entry, an entry without a case, a changed check, an empty row, a missing file, a name that is not in the file, an unknown field, a listed case with a device reason, an automated case that is not listed, and a correct table without problems. Run: they fail.
- [ ] **Step 2:** Write `coverage.ts` with one small function for each kind of problem. Run: they pass.
- [ ] **Step 3:** Write `coverage.json` from D3 with the real names, and a test that runs the check on the repository. Read each named test once and ask whether it shows the check; change the row, not the wording of the check, when it does not. The rows' reasons are short sentences.
- [ ] **Step 4:** In `docs/device-runs.md` replace "Automated cases: none is listed yet" by the list between the two comments, with the sentence that these cases run with the full set and that a change to the contract with real devices runs the affected cases anyway. Describe the table in `T/README.md` in at most 15 lines, with what to do for a new case. No issue number in either file.
- [ ] **Step 5:** Add `docs/device-runs.md`, `docs/evidence/` and `native-bridge/host/tests/` to the extension's `ci-paths`, and `docs/evidence/` to those of the native host. Run `python3 -I scripts/components.py check` and `python3 -m unittest discover -s scripts/tests -p 'test_components.py'`. Rename a test of the table for a moment: the check fails and names it. Commit `test(web-extension): check which device cases are automated`.

## Task 9: Proof and close (tasks 5.1, 5.2)

**Files:** create `evidence.md` in this folder.

- [ ] **Step 1:** Break one line of product code, run the new test, note the test and its message, and put the line back with `git checkout`. (a) The page: the address is kept after three failed tries; "stale-address" fails. (b) The browser: the launcher (its module is the one that `test/launcher.test.ts` imports) always creates a tab; build, run the script, the toolbar line fails; build again. (c) The host's core: no release at the end of the input; `end_of_input_releases_both_links` fails. `git status` is clean afterwards but for `evidence.md`.
- [ ] **Step 2:** Run in parallel where they do not share files: `npm test`, `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run test:browser`, `./gradlew bridgeHostTest`, `python3 -I verify/complexity/cli.py check`, `python3 docs/checks/check_site.py --root .`, `python3 docs/checks/check_agent_files.py`, then `node .agents/harness/verify-gate/cli.mjs run turn-end`.
- [ ] **Step 3:** Prepare `docs/dev/specs/device-case-coverage.mdx` after the model of `device-case-runs.mdx` and its entry in `docs.json` after `docs/dev/specs/device-case-runs`; both enter the repository in the archive step, together with the spec they show.
- [ ] **Step 4:** The pull request says: no product code changed, so no run on real devices; which 21 cases moved to the release set; the calls of "Decided without you"; that `test-connector-browser.mjs` cannot run in the Chromium of CI, and why.
