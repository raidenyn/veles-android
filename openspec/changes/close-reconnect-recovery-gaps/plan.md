Planning: detailed

# Close the Reconnect and Recovery Gaps: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (Execution is `direct`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After an ordinary interruption the connector page reconnects by itself, or says plainly what the user has to do.

**Architecture:** Four small modules in `web-extension/src/connector/` hold the new logic behind ports: `link-releases.ts`, `bluetooth-watch.ts`, `search-devices.ts` and `search-trials.ts`. `ConnectorApp` wires them into its connect, search and pairing paths. The view gets the state of each found device.

**Tech Stack:** TypeScript, Vitest, Playwright (existing browser check), Chrome MV3.

**Spec:** `specs/chrome-connector-page/spec.md`, `design.md` (D1 to D6) and `brainstorm.md` of this change. Read all three first.

## Global Constraints

- Only `web-extension/` and `docs/` change. No host, protocol, Rust or Android change, and no new dependency.
- Unit tests use `SessionClock` or a fake timer list. No sleep and no wall clock.
- New functions score at most 15 on cognitive complexity: `python3 -I verify/complexity/cli.py show <files>`. These are near the limit and must not grow past 15: `runConnectPhone` 14, `scheduleAutomaticRecovery` 13, `handleClose` 15, `recoverLost` 12, `handleChange` 11. Add one call in them, and put the logic elsewhere.
- `web-extension/package.json` lists every test file in `scripts.test`. Add each new test file there.
- Delays: `RELEASE_DELAY_MS` = 5,000 ms; Bluetooth checks after 5,000, 10,000, 20,000, then every 30,000 ms.
- No error text, log or evidence file holds a code, key material, an installation id, a native handle or a Bluetooth address.
- No signing key is made or replaced, no app is uninstalled and no app data is cleared. Never `tccutil reset`.
- Commits: `type(scope): description` with the attribution line of the session.

## Order and intermediate states

Setup once: `./gradlew rustWasm` in the repository root, then `npm ci` in `web-extension/`; `npm test` passes before the first change.

- Tasks 1 and 2 do not depend on each other or on later tasks.
- Task 3 changes what the list shows. Until Task 4 the user still chooses; this state works.
- Task 4 needs Task 3's `searchDevices`, and Task 1's options argument of `connectAt`.
- Task 5 needs Task 4 (`SearchTrials.reset`, the running try) and Task 2 (`PhoneStates.wait` and `stopWaiting`). After Task 4 alone, a waiting phone still needs a click, and a search whose scan ran out still reads "Searching…".
- Task 6 updates the browser check to the behaviour of Tasks 3 to 5. Between Task 3 and Task 6 `npm run test:connector-browser` fails; the unit tests pass after every task.
- Task 7 is documents. Task 8 needs all code committed. Task 9 tests the commit that Task 8 accepted. A later fix in `web-extension/src` makes the affected device rows outdated: repeat them.

## Review Focus

1. The user removes the phone while it is tried: nothing connects afterwards, no row comes back. Test in Task 4.
2. The native port dies during a try, a Bluetooth check or the 5 s wait: no late connect, stop or message on the new port. Tests in Tasks 1, 2 and 4.
3. Bluetooth returns while the user has the pairing list open: the list fills, and the scan stops when the panel is closed. Test in Task 2.
4. The user clicks two devices during one try: only the last one is connected next. Test in Task 4.
5. Two phones restarted sharing at the same time: both connect one after the other without a click. Test in Task 5.

---

## Task 1: Wait for a link that the page closed (tasks.md 1.1)

**Files:**
- Create: `web-extension/src/connector/link-releases.ts`, `web-extension/test/connector/link-releases.test.ts`
- Modify: `web-extension/src/connector.ts` (`handleChange`, `connectAt`, `submitPairingCode`, `finishPairing`), `web-extension/package.json`
- Test: `web-extension/test/connector/remembered-phones.test.ts`, `pairing-app.test.ts`

**Interfaces:**
- Consumes: `RELEASE_DELAY_MS` from `reconnect.ts`; `attemptAfter` as it is.
- Produces:
  ```ts
  export interface ReleaseTimers {
      now(): number;
      setTimeout(fn: () => void, ms: number): unknown;
  }
  export class LinkReleases {
      constructor(timers: ReleaseTimers);
      /** The addresses of all links that this side is closing now. One that is no longer among them ended now. '' is ignored. */
      update(closing: ReadonlySet<string>): void;
      /** True when a connect to the address meets no old link. Undefined and '' are always free. */
      isFree(address: string | undefined): boolean;
      /** Settles when `isFree` is true. */
      free(address: string | undefined): Promise<void>;
  }
  // ConnectorApp
  private connectAt(peerId: string, target: ConnectTarget, options?: { afterMs?: number }): Promise<ConnectOutcome>;
  private addressOf(target: ConnectTarget): string | undefined;
  ```

- [ ] **Step 1: Write the failing module test** `link-releases.test.ts` with a `SessionClock` and a helper `settled(promise): Promise<boolean>` that flushes microtasks:
  ```ts
  it('is free 5 s after the closed link ended', async () => {
      releases.update(new Set(['a']));
      const free = releases.free('a');
      clock.advance(60_000);
      expect(await settled(free)).toBe(false); // still closing
      releases.update(new Set());
      clock.advance(4_999);
      expect([await settled(free), releases.isFree('a')]).toEqual([false, false]);
      clock.advance(1);
      expect([await settled(free), releases.isFree('a')]).toEqual([true, true]);
  });
  it('holds back no other or missing address', () => {
      releases.update(new Set(['a', '']));
      expect(['b', '', undefined].map((each) => releases.isFree(each))).toEqual([true, true, true]);
  });
  it('starts again when a second link to the address is closed during the wait', async () => {
      releases.update(new Set(['a'])); releases.update(new Set());
      const free = releases.free('a');
      clock.advance(3_000);
      releases.update(new Set(['a'])); releases.update(new Set());
      clock.advance(2_000);
      expect(await settled(free)).toBe(false);
      clock.advance(3_000);
      expect(await settled(free)).toBe(true);
  });
  ```
- [ ] **Step 2:** Add the file to `scripts.test`. Run `npx vitest run test/connector/link-releases.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `LinkReleases`.** `free` loops: while closing it waits for the next `update`, else for a timer of the time left, then looks again. `update` drops ends that are `RELEASE_DELAY_MS` old.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5: Write the failing app tests** in `remembered-phones.test.ts`, `describe('a connect after a link that the page closed')`. They use the file's helpers `opened`, `bothConnected`, `posted`, `tick`, `lose`, `die`, `revive`; each link is connected with `platform_hint` `HINT_A` or `HINT_B`:
  - `'waits for the rest of 5 s after a Disconnect'`: disconnect A and acknowledge it, `tick(1_000)`, `connect_phone` A → no new `connect` post and `facts(fixture).connecting` is `true`; `tick(3_999)` → still none; `tick(1)` → one `connect` with `HINT_A`.
  - `'waits while the link is still closing'`: a connect to A fails authentication and its `disconnect` is not answered; `connect` for the same peer on a found device with `HINT_A` → no `connect` in `tick(10_000)`; answer the `disconnect` → a `connect` after exactly `5_000`.
  - `'waits before the repeat of an occupied connect too'`: the connect is refused with `busy`/`already_connected` while a link to the address begins to close → the repeat is posted 5 s after that link ended, not after 1 s.
  - `'does not hold back another phone'`: disconnect A, acknowledge it, disconnect B, acknowledge it 5 s later, `connect_phone` A → posted at once.
  - `'does not wait after a loss'`: `lose` A → the first automatic connect is posted after `tick(1_000)`.
  - `'drops the wait with its port'`: disconnect A, `connect_phone` A, `die`, `tick(5_000)` → the dead port and the new port hold no `connect` for A.
- [ ] **Step 6:** Run `npx vitest run test/connector/remembered-phones.test.ts`. Expected: the first new test FAILS because the connect is posted at once.
- [ ] **Step 7: Wire it in.**
  - Field `releases = new LinkReleases({ now: deps.monotonic ?? (() => performance.now()), setTimeout: clockTimers.setTimeout })`.
  - New `private noteReleases(snapshot: ConnectorSnapshot): void`, called in `handleChange` before the entries of `connectionPeerTargets` are deleted, and not bound to `this.ready`: `releases.update` with the address of each connection in status `disconnecting`: `connection.platformHint ?? connectionPeerTargets.get(handle)?.hint`.
  - `addressOf` returns the hint of the target, or the `platformHint` of that device in `controller.snapshot().devices`.
  - `connectAt`: every attempt first waits: the first one for `options.afterMs`, then each one for `releases.free(addressOf(target))` when `isFree` is false. `attemptAfter` becomes this wait and keeps its check for a gone page, port or session. An attempt without a wait stays as direct as today.
  - `submitPairingCode`: after it took its run number, `await releases.free(addressOf({ deviceHandle }))` when `isFree` is false; return when the run or the step `running` is gone.
  - `finishPairing` passes `{ afterMs: RELEASE_DELAY_MS }`.
  - Test in `pairing-app.test.ts`: `'pairs only after the closed link to the device is down'`: the first pairing on a device with a `platform_hint` fails and its link is closed; a second code for the same device → the `connect` is posted 5 s after the link ended, and closing the pairing during the wait posts none.
- [ ] **Step 8:** Run `npm test`. Existing tests that connect again within 5 s after a Disconnect to the same address (for example `'holds back a phone the user disconnected until the user connects it'` when its target has an address) get a `tick(fixture, RELEASE_DELAY_MS)` before they expect the post. Change no other expectation. Expected: PASS.
- [ ] **Step 9:** Run `npm run typecheck && npm run lint && npm run format:check` and the complexity check. Commit: `fix(web-extension): wait for a closed link before the next connect`.

## Task 2: Notice that Bluetooth is back (tasks.md 1.2)

**Files:**
- Create: `web-extension/src/connector/bluetooth-watch.ts`, `web-extension/test/connector/bluetooth-watch.test.ts`, `web-extension/test/connector/bluetooth-return.test.ts`
- Modify: `web-extension/src/connector/failure-scope.ts`, `web-extension/src/connector/page-text.ts` (`BLUETOOTH_OFF`), `web-extension/src/connector/phones.ts` (`PhoneStates`), `web-extension/src/connector.ts`, `web-extension/package.json`
- Test: `web-extension/test/connector/failure-scope.test.ts`, `page-text.test.ts`, `phones.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // failure-scope.ts
  export function isRadioFailure(failure: FailureLike | null): boolean;
  // bluetooth-watch.ts
  export const BLUETOOTH_CHECK_DELAYS_MS = [5_000, 10_000, 20_000, 30_000] as const; // the last one repeats
  export interface BluetoothWatchPorts {
      setTimeout(fn: () => void, ms: number): unknown;
      clearTimeout(handle: unknown): void;
      /** True ends the watch: the radio is back, or the page shows something that time does not change. */
      check(): Promise<boolean>;
  }
  export class BluetoothWatch {
      constructor(ports: BluetoothWatchPorts);
      get active(): boolean;
      start(): void;              // no effect while active
      stop(): boolean;            // true when it was active
      idle(): Promise<void>;      // settles when no check is in flight, also after stop()
  }
  // phones.ts, PhoneStates; forgetPort clears both sets
  readonly waiting: Set<string>;
  wait(peerId: string, first?: boolean): void;  // the row says to choose Connect, and the search may start by itself later
  stopWaiting(peerId: string): void;  // clears both
  // ConnectorApp: the only callers of controller.startScan and stopScan; they remember the call until it is answered
  private startScan(): Promise<ConnectorResult<ScanStateEvent>>;
  private stopScan(handle: string): Promise<ConnectorResult<ScanStateEvent>>;
  private settleScans(): Promise<void>;  // no check, start or stop in flight, and no scan `stopping` in the snapshot; also settles when the port ends
  ```

- [ ] **Step 1: Failing test of `isRadioFailure`:** true for `scan_failed` and `connect_failed` with each of `radio_off`, `radio_disabled`, `radio_unknown`, `no_adapter`, `adapter_unavailable`; false for `access_denied`, `permission_pending`, `le_unsupported`, for `busy` with `radio_off`, and for `null`. Run, see FAIL, implement, see PASS.
- [ ] **Step 2: Failing tests of `BluetoothWatch`** with a fake timer list like the one in `phone-connects.test.ts` and a `check` under control:
  - `'checks after 5, 10, 20 and then every 30 s'`: with `check` always false the armed delays are `[5_000, 10_000, 20_000, 30_000, 30_000]`.
  - `'arms once for two starts'`; `'starts anew with 5 s after a stop'`.
  - `'runs no second check while one is in flight'`; `'idle waits for the check in flight'`, also when `stop` came meanwhile.
  - `'a stop during a check arms nothing afterwards'`, for a check that returns false.
  - `'a check that returns true leaves it inactive'`; `'a check that throws counts as false'`.
- [ ] **Step 3:** Run, see FAIL, implement, see PASS. A generation number that `stop` increases makes a late check harmless.
- [ ] **Step 4: Failing app tests** in `bluetooth-return.test.ts`. Put the helpers it shares with `phone-search.test.ts` (`tick`, `settle`, `posted`, `last`, `started`, `automatic`, `facts`, `refuse`, `connectPhone`, `scanStarted`, `accept`, `savedHint`, `searchTarget` and what they need) into a new `test/connector/search-harness.ts`, and import them in both files. A local helper `radioOff(fixture)` drives three `unreachable` failures and refuses the search's scan with `scan_failed`/`radio_off`.
  - `'reconnects when Bluetooth is back'`: `radioOff`; `tick(5_000)` → one new `start_scan`; answer started, then stopped → exactly one `stop_scan`, `fixture.view.last.error` is `null`; `tick(RELEASE_DELAY_MS)` → `connect` with `HINT_A`; the saved hint is still `HINT_A`.
  - `'keeps the message while Bluetooth is off'`: refuse the check with `radio_off` → the same error text; the next `start_scan` comes after exactly `10_000`.
  - `'leaves a phone that the user disconnected'`: no `connect` for it after the return.
  - `'gives the other phones a new round when a connect of the user works first'`: two phones, both exhausted; `connect_phone` A succeeds before a check → after `RELEASE_DELAY_MS` a `connect` with `HINT_B`.
  - `'searches for a phone without an address after the return'`: `start_scan` follows the stop of the check's scan, and the target is that phone.
  - `'gives the check to a search that the user opens'`: `connect_phone` for a phone without an address while the check waits for its answer → answer started → no `stop_scan`, no second `start_scan`, the search is open, and `facts` has `searching: true, chooseConnect: false`.
  - `'keeps a Connect that comes while the check stops its scan'`: the check's `stop_scan` is unanswered, `connect_phone` for a phone without an address, then the stop is answered → a second `start_scan`, and the target is that phone.
  - `'keeps a Connect that comes while a closed search stops its scan'`: the same with `close_search`.
  - `'starts one scan for two quick searches'`: `connect_phone` A and B, both without an address, before the first `start_scan` is answered → after the answer there is one `start_scan` and the target is B.
  - `'stops a scan whose search was closed during its start'`: `connect_phone`, `close_search`, then the start is answered → one `stop_scan`.
  - `'starts a new scan after one that just ran out'`: the running scan is `locallyExpired`, `connect_phone` B → no `start_scan` until `scan_state: stopped`, then one, and the target stays B.
  - `'stops the scan of a check after a missing adapter'`: the failure is `no_adapter` with `recoverability: 'fatal'` → the check's scan gets its `stop_scan`, and the message goes away.
  - `'gives the check to a waiting pairing'`: `open_pairing` with the radio off, its scan refused, then the check starts a scan → no `stop_scan`, a found device is in `view.last.search.devices`; `close_pairing` → `stop_scan`.
  - `'shows a missing permission and stops'`: the check is refused with `access_denied` → that error, and no timer posts another `start_scan` in `120_000`.
  - `'forgets the check with its port'`: the port dies while the check waits → no post on the new port besides its own `hello` and connects.
  - `'lets Search again wait for a check'`: the action `search` while the check waits for its answer → without a search target one `start_scan` until the check's scan is stopped, then a second one; with a phone target the check's scan is kept and no second one is posted.
  - `'skips a check while a search waits for its scan'`: the `start_scan` of a `connect_phone` is unanswered when the check is due → no second `start_scan`; the check is armed again.
  - `'skips a check while a scan runs'`: a mid-scan `radio_off` error with the scan still running → no second `start_scan` after `5_000`.
- [ ] **Step 5:** Run `npx vitest run test/connector/bluetooth-return.test.ts`. Expected: FAIL, no second `start_scan`.
- [ ] **Step 6: Wire it in,** by design D2:
  - `applyFailure`: `if (isRadioFailure(failure)) this.bluetooth.start();`
  - `private async checkBluetooth(): Promise<boolean>` as D2's "Check". It remembers `portGeneration` and `session`; on a change it returns `true`, after it stopped its own scan when the port is still the same and nothing uses the scan. It stops with `this.stopScan`, never `runStopScan`, and ignores a refused stop. It must have stopped the scan before `markReady` runs, else `offerSearch` sees a running scan.
  - `markReady`: after its render, `if (this.bluetooth.stop()) this.resumeAfterBluetooth();`. When the failure on the page is no Bluetooth failure, the check calls the same two lines without `markReady`.
  - `private async resumeAfterBluetooth(): Promise<void>`, called with `void`: discards every exhausted `peer:` key with its recovery epoch, sets `this.resuming = true`, awaits `connectRemembered()` and clears the mark in `finally`. Task 5 reads the mark.
  - `scheduleRemembered`: returns when `isSearchedFor(peerId)`; after a successful schedule `phoneStates.stopWaiting(peerId)`.
  - `offerSearch`: returns when `isSearchedFor(peerId)`; where it adds to `chooseConnect` today it calls `phoneStates.wait(peerId)`, and so does `searchForPhone`. `takeOver`, `openSearch` and `notePhoneConnected` call `stopWaiting`.
  - `checkBluetooth` uses `this.startScan` and `this.stopScan` too, but never awaits `settleScans`, which waits for the check. `openSearch` stops its own new scan when `searchTarget` is `null` after the start.
  - `runStopScan` uses `this.stopScan`. `runScan` and `recoverBySearch` await `settleScans()`, check the session again, and start a scan only when none is in state `started`.
  - The check hands its scan to a waiting pairing by setting `searchTarget = { kind: 'pair' }` and `searchByUser = true` itself. It must not await `openSearch`: that waits for the check.
  - `openSearch`: after it set the target and rendered, `await this.settleScans();` and return when the page is gone or `this.searchTarget !== target`. When a scan already runs in state `started`, it also runs `dropDoubtedAddresses`.
  - `handleClose`, `runShutdown` and `dispose` call `this.bluetooth.stop()`. In `handleClose` put it next to `this.connects.stop()`.
  - `BLUETOOTH_OFF` = `'Turn Bluetooth on. This page notices it and connects again.'`; update the texts that tests expect.
- [ ] **Step 7:** Run `npm test`, typecheck, lint, format and complexity checks. Expected: PASS. Commit: `fix(web-extension): reconnect when Bluetooth is turned on again`.

## Task 3: A search list without repeats (tasks.md 2.1)

**Files:**
- Create: `web-extension/src/connector/search-devices.ts`, `web-extension/test/connector/search-devices.test.ts`
- Modify: `web-extension/src/connector.ts`, `web-extension/src/connector/view-model.ts` (`ViewModelContext`, `pageParts`), `web-extension/package.json`
- Test: `web-extension/test/connector/view-model.test.ts`, `page-view.test.ts`, `phone-search.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // ConnectorApp: the scan that the list shows, also after it stopped (design D3)
  private listScan: string | null = null;
  // ViewModelContext
  listScan?: string | null;
  // search-devices.ts
  export interface SearchDevice { handle: string; label: string; platformHint?: string }
  /** `linked`: the handles of the connections that belong to a phone. */
  export function searchDevices(snapshot: ConnectorSnapshot, listScan: string | null, linked: ReadonlySet<string>): SearchDevice[];
  ```

- [ ] **Step 1: Failing tests.** `phone-search.test.ts`, on `view.last.search.devices`: a second search shows only the device of its own scan; the list stays after Stop search, also while a Bluetooth check runs its scan; a target change keeps the list of the running scan; Search again after Stop search empties the list until the new scan reports a device. `search-devices.test.ts`, on hand-written snapshots: leaves out devices of another scan; leaves out a device whose handle a linked connection uses; leaves out a device whose `platformHint` a linked connection has; keeps the device of a connection that is not linked, in status `connected` and `disconnecting`; two devices without a hint both stay although a linked connection has none either; returns generations `[3, 2, 1]` in this order; returns `[]` for the scan `null`.
- [ ] **Step 2:** Run both, see FAIL. Implement. `searchDevices` drops `advertisementBytes`, `scanHandle` and `generation` from its result. `listScan` is set in `openSearch` and `runScan` from the started event or the running scan, and in `checkBluetooth` when a search or a pairing keeps its scan; `openSearch` for a new target and the action `search` clear it, before their first `await`, unless that scan is in state `started`; `handleClose` clears it.
- [ ] **Step 3:** `pageParts` takes the panel's devices from `searchDevices(snapshot, context.listScan ?? null, linked)` with `canConnect: ble`; pass the snapshot in; `linked` is the set of the `connectionHandle`s of `context.phones`. `view.devices` keeps `deviceRows`. Snapshots in `view-model.test.ts` and `page-view.test.ts` that expect a listed device get a context `listScan` equal to its `scanHandle`; in the `page()` fixture of `view-model.test.ts` the found device shares its address with the link, so `search.devices` is `[]`.
- [ ] **Step 4:** Run `npm test` and the static checks. Expected: PASS. Commit: `fix(web-extension): list only devices of the current search`.

## Task 4: Try the found devices (tasks.md 2.2 and 2.3)

**Files:**
- Create: `web-extension/src/connector/search-trials.ts`, `web-extension/test/connector/search-trials.test.ts`, `web-extension/test/connector/automatic-tries.test.ts`
- Modify: `web-extension/src/connector.ts`, `src/connector/phones.ts` (`rowNote`), `src/connector/panels.ts`, `src/connector/view-model.ts`, `src/connector/page-view.ts` (`renderSearch`, `updateDevice`), `web-extension/package.json`
- Test: `phone-search.test.ts`, `pairing-app.test.ts`, `page-text.test.ts`, `page-view.test.ts`

**Interfaces:**
- Consumes: `searchDevices`, `SearchDevice` (Task 3); `connectAt(..., options)` (Task 1); `search-harness.ts` (Task 2).
- Produces:
  ```ts
  // search-trials.ts
  export type TrialState = 'trying' | 'next' | 'failed';
  export interface TrialPorts {
      /** The phone that may be tried now, else null. */
      wanted(): string | null;
      /** The devices of the search, newest first. */
      devices(): readonly SearchDevice[];
      /** The addresses that belong to other phones. */
      taken(peerId: string): Promise<ReadonlySet<string>>;
      connect(peerId: string, deviceHandle: string): Promise<ConnectOutcome>;
      onChange(): void;
  }
  export class SearchTrials {
      constructor(ports: TrialPorts);
      /** The phone of the running try, else null. */
      get peerId(): string | null;
      states(): ReadonlyMap<string, TrialState>;
      poke(): void;
      /** A new search: every device may be tried again. A running try goes on. */
      reset(): void;
      /** Runs `run` after the running try, unless a newer choice came or `stillWanted()` is false by then. */
      choose(handle: string, stillWanted: () => boolean, run: () => Promise<ConnectOutcome | null>): Promise<void>;
      /** Forgets a choice that waits; one that runs goes on. */
      cancelChoice(): void;
      /** True while a choice waits or runs. */
      get choosing(): boolean;
      /** Settles when neither a try nor a choice runs. */
      idle(): Promise<void>;
  }
  // connectAt options
  { afterMs?: number; trial?: boolean }
  // panels.ts
  export interface FoundDevice { handle: string; label: string; canConnect: boolean; trial: TrialState | null }
  // ViewModelContext
  trials?: ReadonlyMap<string, TrialState>;
  ```

- [ ] **Step 1: Failing tests of `SearchTrials`** with fake ports and held promises:
  - `'tries the newest device first and then the next'`; `'tries a device once in a search'`; `'tries it again after a reset'`; `'does not use up a device whose try began before a reset'`: the old try fails after the reset → no mark, and the same device is tried for the new phone.
  - `'runs one try at a time'`: ten pokes, one `connect`.
  - `'passes over a device of another phone'`: its state is not `failed`, and no `connect` runs for it.
  - `'reads the addresses only when there is a new device'`: `taken` is called once for three pokes with the same single device.
  - `'does nothing when the phone is no longer wanted after the read'`.
  - `'marks a device that failed'` for the scopes `address` and `phone`; `'stops after a full limit, Bluetooth or the bridge failed'`: no further `connect` until `reset`.
  - `'runs a choice after the try and before the next device'`: states are `trying` and `next` meanwhile.
  - `'runs only the last of two choices'`; `'drops a choice that is no longer wanted'`; `'drops a waiting choice that was cancelled'`; `'is idle only after a running choice too'`; `'ignores a choice of the device that is being tried'`, but not after a reset.
  - `'goes on with the other devices after a choice failed'`: the chosen device is marked `failed` and is not tried again.
- [ ] **Step 2:** Run, see FAIL, implement, see PASS. `run` returns `null` when it did not connect at all; then the device keeps no mark. The class calls `onChange` when a state changes, and `poke()` itself after each try and choice.
- [ ] **Step 3: Failing app tests** in `automatic-tries.test.ts`. A local helper `found(fixture, handle, hint)` emits `deviceFoundEvent`. The search is opened by `connect_phone` with a refused saved address (`unreachable`) and `scanStarted`:
  - `'connects a phone at its new address without a choice'`: `found` → a `connect` with that device handle; accept with `NEW_HINT` → the saved hint is `NEW_HINT`, the search is closed, one `stop_scan`.
  - `'does the same after three automatic failures'`.
  - `'leaves a wrong phone in the list only'`: `impostor` on the first device → `facts(fixture).failure` is the one of the saved address with its old `inARow`, `userFailure` is unchanged, the entry's `trial` is `failed`; the second device is tried and connects.
  - `'keeps a connected phone untouched during tries'`: a second phone's link and session stay, with no `disconnect` for it.
  - `'passes over the address of another remembered phone'`, and `'passes over the device that another phone is connecting to'`.
  - `'keeps the entry while the phone authenticates'`: after the `connected` event and before the handshake ends, and again while the failed link closes, `view.last.search.devices` still has the device, and the panel's text is not the one for "no phone found".
  - `'tries the device again for the phone that the user turned to'`: the try for A runs, `connect_phone` B, the try ends as `impostor` on a link with a `platform_hint` → the next `connect` has the same device handle and is posted 5 s after that link ended, and B connects.
  - `'moves a search with a list to another phone'`: the list is complete, `connect_phone` B posts a `connect` without a further device event.
  - `'keeps the row on Searching during a try'`: `facts` has `searching: true, connecting: false`; after `close_search` it has `searching: false, connecting: true`.
  - `'ends the tries when the limit is full'`: `cap_exceeded` → the row's failure has the scope `capacity`, and no `connect` follows for the second device.
  - `'connects nothing after the phone is removed during a try'` (Review Focus 1): `remove_phone`, then the `connected` event → one `disconnect` for that handle, no row, no further `connect`.
  - `'forgets the try with its port'` (Review Focus 2).
  - `'connects the last of two choices after the try'` (Review Focus 4): the chosen device's `connect` is the next post, `userFailure.chosen` is `true` when it fails.
  - `'connects a choice although the scan ran out meanwhile'`, and `'drops a choice when the user closes the search'`.
  - `'does not try for an unfinished phone'` with `state: 'pending'`; `'tries nothing after Stop search'`; `'tries again after Search again'`: after Stop search and Search again, no `connect` is posted for the old device when the new scan starts, only after it reports a device, and then once; `'tries nothing while a pairing chooses'`.
  - In `pairing-app.test.ts`: `'waits with the enrollment for a running try'`: no second `connect` until the try is refused; `'waits for the link of a failed try on the same device'`: the try ends as `impostor` on a link with a `platform_hint` → the enrollment's `connect` comes 5 s after that link ended; and `'does not enroll when the pairing was closed meanwhile'`.
- [ ] **Step 4:** Run, see FAIL.
- [ ] **Step 5: Wire it in,** by design D4:
  - `private wantedPhone(): string | null` holds the conditions of `wanted()`. `private searchStopped = false` is set by the action `stop_scan` and cleared by the action `search` and by `openSearch`.
  - `private async takenAddresses(peerId: string): Promise<ReadonlySet<string>>`: saved addresses of other peers, the hints of `connectionPeerTargets` of other peers, and the addresses in a new map `connectingTo` (peer id to `addressOf(target)`), which `connectAt` sets for a run that it starts and clears when the run ends. `handleClose` clears it.
  - `connect` port: `connectAt(peerId, { deviceHandle }, { trial: true })`. In `connectAt` a failed outcome of a trial goes to `noteOutcome` only when its scope is neither `address` nor `phone`.
  - `phoneFacts().connecting`: `inFlight(peerId) && !(this.trials.peerId === peerId && this.isSearchedFor(peerId))`.
  - The `devices` port is `searchDevices(controller.snapshot(), this.listScan, new Set(connectionPeerTargets.keys()))`.
  - `poke()` at the end of `handleChange`, and on every way out of `openSearch` that leaves the search open, also when it reuses a running scan. `reset()` in `openSearch` whenever its phone is not the phone of the target before, `null` included, and in the action `search` before `runScan`. Add the test `'tries again in a search that takes over the scan of a check'`: a try ended with `radio_off`, the search closed, `connect_phone` A during a check → a found device is tried.
  - `rowNote` adds "Choose Connect to search for this phone." only while the row's Connect is visible; add a case to `phones.test.ts`.
  - `runChoice` with a phone target goes through `trials.choose`; `stillWanted` is: the target is still this one or `null`, no pairing is open, and the phone has no link and is not removed. `closeUserSearch` and `openPairing` call `trials.cancelChoice()`. Its body stays: `takeOver`, `connectAt`, `userFailure` with `chosen: true`.
  - `submitPairingCode` awaits `trials.idle()` before Task 1's wait for the address, and the check of the run and the step follows both.
- [ ] **Step 6: Failing view tests, then the view.** `page-text.test.ts` for `searchPanel` with "Pixel 8": one device `trying` or `next` → `'Trying the phones nearby to find Pixel 8…'`; all devices `failed` → `'Pixel 8 was not among these phones. Check that sharing is on in Veles, or choose a phone to try it again.'`; one `failed` and one `null` → `'Choose Pixel 8 from the list.'`. The pairing panel ignores tries: its devices have `trial: null`. `page-view.test.ts`: the entry shows `'Trying…'`, `'Next'`, `'Did not connect'` or an empty, hidden part between the name and the button; the button stays enabled and keeps the focus when the state changes. Implement with a second part of class `muted` in the list item; `updateDevice` then reads the button at index 2.
- [ ] **Step 7: Move the existing tests to the new order.** In `phone-search.test.ts`: `chooseDevice` stays a choice for `pending` phones; for active phones a new helper `triedDevice` emits the device and returns the automatic `connect`. `'drops a stale address and searches, then stores the new one'` and `'turns to another phone without a second scan'` use it. `'names the phone for a wrong device and keeps searching'` lets the automatic try fail first, then chooses the device and keeps its expectations. `'keeps the saved address …'` tests stay as they are.
- [ ] **Step 8:** Run `npm test` and the static checks. Expected: PASS. Commit: `feat(web-extension): try the found phones when an address changed`.

## Task 5: No dead end (tasks.md 3.1)

**Files:**
- Modify: `web-extension/src/connector.ts`, `web-extension/src/connector/panel-focus.ts`
- Create: `web-extension/test/connector/search-end.test.ts`; add it to `web-extension/package.json`
- Test: `web-extension/test/connector/page-interaction.test.ts`

**Interfaces:**
- Consumes: `search-harness.ts`, `SearchTrials`, `PhoneStates.wait`, `stopWaiting`, `waiting`, `chooseConnect`.
- Produces: `private noteScanEnd(snapshot: ConnectorSnapshot): void`, `private offerWaiting(): void`.

- [ ] **Step 1: Failing tests** in `search-end.test.ts`:
  - `'closes a search whose scan ran out'`: the host sends `scan_state: stopped` without a request → target `null`, `facts` has `searching: false, chooseConnect: true`, the row's `connect.visible` is `true`, its note contains `'Choose Connect to search for this phone.'`, and no new `start_scan` in `120_000`.
  - `'does the same when the scan fails'`, with the page's error shown.
  - `'keeps the list after Stop search'`: the panel is open and holds the found device.
  - `'keeps a pairing whose scan ran out'`: the step stays `choose`.
  - `'searches for the waiting phone after the first one connected'` (Review Focus 5): two phones exhausted, both with new addresses; A connects by a try; answer `stop_scan` → a new `start_scan` with target B; B's device is found and connects. No action was sent.
  - `'starts no search behind a finished pairing panel'`: step `paired`, another phone exhausted → no `start_scan`, `chooseConnect: true`; `close_pairing` → `start_scan` with that phone.
  - `'closes a finished pairing panel for a search of the user'`: step `paired` and step `failed`; `connect_phone` for a phone without an address → `pairingView.step` is `closed` and `view.last.search.phone` names the phone.
  - `'keeps the fingerprint when the saved address works'`: step `paired`, `connect_phone` connects → the step is still `paired`.
  - `'keeps a waiting phone behind the finished panel'`: B waits, the paired phone connects while the panel is in step `paired` → no `start_scan`, B still says to choose Connect; `close_pairing` → `start_scan` with target B.
  - `'starts no waiting search with Bluetooth off'`: A's search is refused with `radio_off`, B waits, `open_pairing` is refused too, `close_pairing` → no further `start_scan` before the next check, and B still says to choose Connect.
  - `'goes on with the waiting phone when the scan ran out before the try succeeded'`.
  - `'goes back to a search that a pairing replaced'`, also when another phone was waiting already: search for A, `open_pairing`, `close_pairing` → target A.
  - `'goes back to it also when the pairing closed during a try'`: the try for A runs, `open_pairing`, `close_pairing`, then the try fails → `start_scan` with target A.
  - `'keeps a choice before a waiting phone'`: A is searched, B waits, the user chooses a device during a try, the scan runs out, the try fails → the next post is the `connect` of the choice; when it fails too, `start_scan` with target B.
  - `'keeps the search when Search again meets a scan that runs out'`: `search` while the scan is `locallyExpired`, then `scan_state: stopped` → one `start_scan`, and the target is still the phone.
  - `'goes on with the waiting phone when the scan was just running out'`: A connects while its scan is `locallyExpired` and not yet reported stopped → B's `start_scan` follows the `scan_state: stopped`.
  - `'says nothing about Connect on a phone that connected'`: the scan runs out during a try, and the same with `open_pairing` during a try; during the try the row's note does not contain `'Choose Connect'`; the try succeeds → `facts` has `chooseConnect: false`, and after the link is lost no `start_scan` comes before the cycle's first `connect`.
  - `'does not search twice for phones that are gone'`: A's scan runs out during a try that then fails → no `start_scan` in `600_000`.
  - `'does not search again after the user closed the search'`: `close_search`, then another phone connects → no `start_scan`.
- [ ] **Step 2:** Run, see FAIL.
- [ ] **Step 3: Implement** by design D5 and D6. `noteScanEnd` keeps the scans of the last snapshot with `status` and `locallyExpired`. It acts when the scan `listScan` left, was not `stopping` or was `locallyExpired`, and the target is a phone: target `null`, `stopWaiting`, `chooseConnect.add`. It is called in `handleChange` before `trials.poke()`. `offerSearch` treats `pairingFlow.open` as busy. `openSearch` with `byUser` and a phone target closes a flow that is open and not busy. `openPairing` calls `phoneStates.wait(peerId, true)` for a replaced phone target before it starts. `offerWaiting` returns at once, and changes nothing, while `searchTarget` is not `null`, `pairingFlow.open`, `isPairing()`, `isBluetoothFailure(this.failure)`, `this.resuming` or `trials.choosing`. `resumeAfterBluetooth` calls it in its `finally`, after it cleared the mark. The test `'gives the other phones a new round when a connect of the user works first'` of Task 2 must still pass; add to it that no `start_scan` is posted for B. Every `notePhoneConnected` calls it, after `await closeSearch()` when that phone was searched for. `closePairing` calls it after `await closeSearch()`, and so do the `connect` port of the tries, after a connect that failed while `searchTarget` is `null`, and `runChoice` after `trials.choose` has settled, also when the choice was dropped. When `offerWaiting` finds no target but a scan in the snapshot, it sets a mark, and `noteScanEnd` calls it again when no scan is left. `offerWaiting` takes the first phone in `waiting` with `isFreeToConnect` that is not removed and whose cycle is neither scheduled nor in flight.
- [ ] **Step 4: Focus.** Failing test in `page-interaction.test.ts`: the focus is on Connect of a row while the panel of a finished pairing is open; the next model has the pairing closed and a search by the user for a phone → the focus is on `search-heading`; after the search closed it is on that Connect button. `PanelFocus` remembers which panel it entered (`pairing` or `search`) and enters again when a phone's search follows a pairing.
- [ ] **Step 5:** Run `npm test` and the static checks. Expected: PASS. Commit: `fix(web-extension): close a search that ended and show the next step`.

## Task 6: The page in a real Chromium (tasks.md 2.3)

**Files:**
- Modify: `web-extension/scripts/test-connector-browser.mjs`

The script seeds three active phones without an address. So the page searches for Phone A when the bridge is ready, B and C wait, and each next search starts by itself. The new order of the script:

- [ ] **Step 1: Start and pairing panel.** After `ready`, `startScan(page, SCAN_FIRST)` answers the automatic search for Phone A (new handle constant). The keyboard opens pairing, which reuses that scan: remove `startScan(page, PAIR_SCAN)` and the constant. After Close, `answerStopScan(page, SCAN_FIRST)`. Replace the wait for a hidden panel: `#pair-button` has the focus, then `startScan(page, SCAN)` answers the resumed search and `#search-heading` reads "Find Phone A" while the focus is still on `#pair-button`.
- [ ] **Step 2: Three phones.** `connectViaUi` takes no row and clicks nothing: it awaits the `connect` post, checks its `device_handle` and goes on as today. The first search emits A, then B and C; the list order is C, B, A, and the focus check uses `#device-list button[data-handle="${DEVICE_A}"]`, also while its entry reads "Trying…". After A connected, `startScan(page, SCAN_B)` and later `startScan(page, SCAN_C)` answer searches that nobody clicked; replace `openSearch` there. Each lists exactly one device.
- [ ] **Step 3: A scan that runs out.** After the Disconnect of Phone C: `openSearch(page, 'Phone C', SCAN_ENDS)` (new handle constant), then emit `scan_state: stopped` for it without a `request_id`. The search panel is hidden, and the row of Phone C shows Connect and "Choose Connect to search for this phone."
- [ ] **Step 4: The unproven link.** `openSearch(page, 'Phone C', SCAN_AGAIN)` as today. The link of `CONNECTION_D` is now a try: replace the `#error-banner` expectation `'This was not Phone C'` by `'Did not connect'` in `#device-list`.
- [ ] **Step 5:** Run `npm run build && npm run test:connector-browser && npm run test:bundle`. When Chromium is missing, install Playwright's Chromium or set `VELES_TEST_CHROMIUM`. Expected: every line `ok`, exit code 0. Commit: `test(web-extension): follow the automatic tries in the browser check`.

## Task 7: Documents (tasks.md 4.1)

**Files:**
- Modify: `docs/rfcs/2026-08-21-otp-external-devices.md`, `docs/otp-07-connector.md`, `docs/otp-19-multi-peer.md`

- [ ] **Step 1: RFC.** After the amendments of 2026-12-25 add: "Amended on 2026-12-26 (owner decision, given in the task thread of #241; not a GitHub approval): when a paired phone does not answer at its saved address, the connector tries the phones that its search finds, each once per search and one at a time, until the paired phone authenticates. The user can still choose. This replaces the explicit selection for paired phones in "Later use". The first pairing keeps the explicit selection. A foreign Veles phone nearby can get a short connection and sees the installation id of the computer; no code is sent to it." Change step 4 of "Later use" and the paragraph after the list to match. In "Connector tab" the words "explicit phone selection" become "phone selection".
- [ ] **Step 2: `docs/otp-07-connector.md`,** the bullets on saved addresses and reconnect: the 5 s wait, the Bluetooth check with its delays, the automatic tries, the end of a search.
- [ ] **Step 3: `docs/otp-19-multi-peer.md`:** add to the limits table what the user sees and does for: a wrong phone nearby (up to about 25 s per phone; choose the right one, it is next); a finished pairing panel (choose Connect or close the panel); a search that ended (choose Connect); a hidden page (the check can be later; bring the page to the front). Correct "Choose the phone from the search list" in "Several Chrome profiles" to what the page now does.
- [ ] **Step 4:** Run `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: PASS. Commit: `docs: describe how the connector finds a phone again`.

## Task 8: Whole-branch review (tasks.md 5.1)

- [ ] **Step 1:** Review the branch as the apply procedure of the schema says, against this change folder. Fix and commit what it finds.
- [ ] **Step 2:** Run `node .agents/harness/verify-gate/cli.mjs run task-end`. Expected: PASS. Note the commit: Task 9 tests exactly this one.

## Task 9: Device runs and evidence (tasks.md 5.2, 5.3, 5.4)

**Files:**
- Create: `docs/evidence/reconnect-recovery/<commit>/` with `manifest.json`, `SHA256SUMS`, `windows.md`, `macos.md` and the action logs. Take the form from `docs/evidence/ble-link-release/f9c01af/`.

Preparation: load the skill `homepc:homepc`. Ask the other threads that use the devices before you take them (memory note "Shared home devices"). Build the extension's development channel, the host and the debug app from the commit of Task 8. Compare the signing certificate of the installed app with the new build before the install; on a difference stop and ask. Use a new Chrome for Testing profile. Log each action and each changed row text with a time, by a script over the Chrome DevTools protocol. A device or permission that is missing is asked for as `task-run` says; it is never reported as tested.

- [ ] **Step 1: Windows, item 1.** Phone A and phone B connected. Disconnect A, choose Connect about 1 s later; five times. Pass: each time A reads "Connecting…" and then "Connected" with no "could not be verified", and B stays "Connected".
- [ ] **Step 2: Windows, item 2.** Turn the computer's Bluetooth off in Windows, wait until the page asks to turn it on, turn it on, and touch nothing. Three times. Pass: both phones are "Connected" within 90 s of the radio's return. Once more after Disconnect of A: only B returns.
- [ ] **Step 3: Windows, item 3.** With B connected: A's sharing off and on; three times. Then force-stop and open A's app; once. Pass: A is "Connected" without a click, B keeps its link, and a code sent to B during the tries arrives. Record the time from sharing on to "Connected".
- [ ] **Step 4: Windows, wrong phone.** Disconnect phone B, then remove it in Chrome (the page says that the phone may still list this computer). B now advertises as a foreign phone. Repeat Step 3 once with A. Pass: A connects without a click; the list never repeats an entry. Pair B again afterwards.
- [ ] **Step 5: Windows, item 4.** Pair B and leave the finished panel open, then A's sharing off and on. Pass: A's row offers Connect and says to choose it; Connect closes the panel, shows the search and connects A. Repeat and close the panel instead of choosing Connect.
- [ ] **Step 6: macOS, item 3.** With the canonical signed test bundle, started as `.agents/rules/native-bridge-test-app-tcc.md` says: Step 3 with one phone, once for sharing and once for the app restart.
- [ ] **Step 7:** Write the results, also failures and rows that did not run, with the commit, versions and device models. Check the files for installation ids, handles, addresses, codes and names. Make `SHA256SUMS`. Commit: `docs(evidence): reconnect and recovery runs of #241`.
- [ ] **Step 8:** Post one comment on issue #102 that links the pull request and the evidence folder and names the retested items. Restore the devices: test pairings removed, sharing and Bluetooth as before, the test Chrome closed, the host registration removed. Tell the threads that wait for the devices.
- [ ] **Step 9:** When a row fails: use superpowers:systematic-debugging, fix it in the task that owns the code with a test, repeat Task 8, and repeat the affected rows. When a gap cannot be closed, state it as a limit with the user's step in `docs/otp-19-multi-peer.md` and in the pull request.
