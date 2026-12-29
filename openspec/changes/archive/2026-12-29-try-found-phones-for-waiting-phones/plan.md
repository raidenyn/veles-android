Planning: detailed

# Tries for all lost phones: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A lost phone that waits for its search connects in the running search of another lost phone, without a click.

**Architecture:** `SearchTrials` keeps "used" and "failed" for each phone and asks its port for a list of phones: the searched one, then the waiting ones. `ConnectorApp` builds the list, pokes the tries when a phone begins to wait, and shows the panel only the searched phone's marks. The replay of the recorded device case proves it, then the real devices do.

**Tech Stack:** TypeScript, vitest with an injected clock, the device matrix tool.

**Spec:** `design.md` (D1 to D7), `specs/` and `brainstorm.md` of this folder.

## Global Constraints

- Tests never sleep and never read the wall clock.
- A new function scores at most 15: `python3 -I verify/complexity/cli.py show <files>`.
- No new dependency. No new test file, so `scripts.test` in `web-extension/package.json` stays.
- `web-extension/test/device-matrix/cases/other-fails.json` stays byte for byte as it is.
- Commits are Conventional Commits and end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Commands run in `web-extension/` unless a step says otherwise. Before the first one, in a new worktree: `npm ci`, and `./gradlew rustWasm` in the repository root.

## Review Focus

- A new device appears while an old one is tried for the waiting phone: the next try is the new device for the searched phone. Test in Task 1.
- The addresses cannot be read: one read for each poke from outside, no endless loop. Test in Task 1.
- The user disconnected the second phone, or an automatic attempt for it is planned: no try for it. Test in Task 2.
- The user closes the search during a try for the waiting phone: the try ends, and nothing else of that search is tried. Test in Task 2.
- A connection limit is full in a try for the waiting phone: no further try for any phone, and that phone's row says that there is no room. Test in Task 2.

## Order and intermediate states

Task 1 changes the interface of `SearchTrials`, so Task 2 must follow before the types pass: they are one commit. After Task 2 one test fails, the replay of `other-fails`, because its record has no answer to the new connect; Task 3 repairs it. Tasks 1 to 3 are pushed together only. Task 4 needs the built extension of Tasks 1 to 3.

---

### Task 1: `SearchTrials` for several phones (tasks.md 1.1)

**Files:**
- Modify: `src/connector/search-trials.ts`
- Test: `test/connector/search-trials.test.ts`

**Interfaces, produced:**

```ts
interface TrialPorts {
    /** The phones that a device may be tried for now, the searched one first. */
    wanted(): readonly string[];
    // devices, taken, connect, onChange: unchanged
}
class SearchTrials {
    get peerId(): string | null; // of a running automatic try only, null for a choice
    states(peerId: string): ReadonlyMap<string, TrialState>;
    choose(handle: string, peerId: string, stillWanted: () => boolean,
        run: () => Promise<ConnectOutcome | null>): Promise<void>;
    // poke, reset, cancelChoice, idle, choosing: unchanged
}
```

- [ ] **Step 1: Fit the test's `setup()`** to the interface. `world.phone: string | null` becomes `world.phones: string[]` (default `['A']`; `null` becomes `[]`), `wanted: () => world.phones`, `states(peerId = 'A')`, and `choose(handle, stillWanted?, run?, peerId = 'A')`. The existing tests keep their assertions; where one reads the states after `world.phone = 'B'`, it reads `states('B')`.

- [ ] **Step 2: Write the failing tests**, `world.phones = ['A', 'B']` in each unless said otherwise:

```ts
it('tries a device for the next phone after it failed for the first one', async () => {
    const r = setup();
    r.world.phones = ['A', 'B'];
    await r.poke();
    await r.connects[0].answer(failed('phone'));
    expect(r.connects.map(({ peerId, handle }) => [peerId, handle])).toEqual([['A', 'd2'], ['B', 'd2']]);
    await r.connects[1].answer(failed('phone'));
    await r.poke();
    expect(r.connects).toHaveLength(2);
});
```

  - `'tries a used device for a phone that is wanted only later'`: phones `['A']`, `d2` fails; then `['A', 'B']` and a poke; connects are A:d2, B:d2.
  - `'tries all devices for the first phone before the next one'`: `r.two()`, every answer `failed('phone')`; connects are A:d2, A:d1, B:d2, B:d1.
  - `'comes back to the first phone for a new device'`: A:d2 failed, while B:d2 runs the devices become `d3, d2`; after B's failure the third connect is A:d3.
  - `'goes to the next phone when all devices of the first belong to others'`: `takenReads` returns `new Set(['x'])` for A and an empty set for B, `d2` has `platformHint: 'x'`; the only connect is B:d2.
  - `'reads unreadable addresses once'`: `takenReads` rejects; after one poke it was called once and nothing was connected.
  - `'shows each phone only its own marks'`: A:d2 failed and B:d2 running: `states('A')` is `{ d2: 'failed' }`, `states('B')` is `{ d2: 'trying' }`, `trials.peerId` is `'B'`.
  - `'runs a choice for a device that is tried for another phone'`: while B:d2 runs, `choose('d2')` for A: `states('A')` is `{ d2: 'next' }`, `choosing` is true, and after B's failure the choice runs.
  - `'stops for every phone after a limit'`: A:d2 failed, B:d2 answered `failed('capacity')`, `d1` added, poke: two connects in all.

- [ ] **Step 3: Run them:** `npx vitest run test/connector/search-trials.test.ts`. Expected: the new tests fail.

- [ ] **Step 4: Implement** by design D2 to D4: `used` and `failed` as `Map<string, Set<string>>`; `active: { handle; peerId; chosen: boolean; search } | null`; `Choice` gets `peerId`; `finish` and `note` take the ended `active`. The one part that the tests do not fully determine is the end of `tryNext`:

```ts
const taken = await this.ports.taken(peerId).catch(() => null);
this.reading = false;
if (this.waiting !== null) return this.runChoice();
// Another poke would read the same unreadable addresses again.
if (taken === null) return this.settle();
const wanted = this.ports.wanted().includes(peerId);
const device = wanted ? this.freeDevice(peerId, taken) : undefined;
if (device === undefined) {
    // Another phone may still have a device to try.
    this.poke();
    this.settle();
    return;
}
```

- [ ] **Step 5: Run again.** Expected: all pass. `npm run typecheck` still names `src/connector.ts`; go on with Task 2 before the commit.

### Task 2: The page tries for the waiting phones (tasks.md 1.2, 1.3)

**Files:**
- Modify: `src/connector.ts` (constructor ports, `wantedPhone`, `offerSearch`, `runChoice`, `stillChosen`, `render`), `src/connector/search-devices.ts` (export `usedBy`)
- Test: `test/connector/automatic-tries.test.ts`

**Interfaces:** consumes Task 1. Produces nothing for later tasks but the behaviour.

- [ ] **Step 1: Write the failing tests** in a new `describe('tries for a phone that waits')`. Its helper `bothLost()` does what `bothExhausted()` in `search-end.test.ts` does (move that function, with its assertion, to `search-harness.ts` and import it in both files) and then `scanStarted`. The first phone is the searched one, `fixture.extra[0]` the waiting one. Each link of one test needs its own handle: `impostor` and `accept` both default to `HANDLE_CONNECTION`, and a handle that is used twice leaves the handshake helper waiting. A third one is `c000000000000003`.

```ts
it('connects the other lost phone when the device failed as the first one', async () => {
    const fixture = await bothLost();
    const other = fixture.extra[0];
    await found(fixture, HANDLE_DEVICE, 'winrt:phone-b-new');
    await impostor(fixture, last(fixture, 'connect'), 'winrt:phone-b-new');
    const count = connects(fixture).length;
    await tick(fixture, RELEASE_DELAY_MS);
    expect(connects(fixture)).toHaveLength(count + 1);
    expect(tried(fixture)).toBe(HANDLE_DEVICE);
    // During the try, the first phone's panel and row stay.
    expect(entry(fixture, HANDLE_DEVICE)?.trial).toBe('failed');
    expect(fixture.view.last.search.text).toContain('was not among these phones');
    expect(facts(fixture)).toMatchObject({ searching: true, connecting: false });
    expect(facts(fixture, other.peerId)).toMatchObject({ connecting: true });

    await accept(fixture, last(fixture, 'connect'), other.phone, HANDLE_CONNECTION_2, 'winrt:phone-b-new');
    await flush();
    expect(facts(fixture, other.peerId).connectionHandle).toBe(HANDLE_CONNECTION_2);
    expect(await savedHint(fixture, other.peerId)).toBe('winrt:phone-b-new');
    expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    expect(facts(fixture).searching).toBe(true);
    expect(posted(fixture, 'stop_scan')).toEqual([]);
    expect(posted(fixture, 'start_scan')).toHaveLength(1);
});
```

  - `'goes on to find the first phone'`: after the above, `HANDLE_DEVICE_2` is found and accepted as the first phone; both rows have a link and the scan is stopped.
  - `'tries a device that was found before the phone began to wait'`: the first phone's three attempts fail while the second's third attempt is still open; the device is found and fails as the first phone; no connect to the device goes out for the second phone; the same holds with its next attempt planned but not yet sent; then its third attempt is refused, and after `RELEASE_DELAY_MS` the device is connected again.
  - `'leaves no trace of a failed try on the waiting row'`: the device fails for both; `facts(other).failure` equals the value before the tries, `chooseConnect` is true, and `tick(fixture, 60_000)` brings no further connect.
  - `'does not try for a phone that the user disconnected'` (a check of behaviour that already holds, since such a phone never waits): only the first phone is lost and the second was connected and then disconnected with `{ type: 'disconnect', connectionHandle }`; the device fails as the first phone; no further connect.
  - `'tries nothing after the user closed the search'`: `close_search` during the try for the waiting phone, with `HANDLE_DEVICE_2` found as well; the try is refused as `unreachable`; the number of connects stays (a new search for the waiting phone may start, as after any try).
  - `'ends the tries of all phones when the limit is full'`: the try for the waiting phone is refused with `cap_exceeded`; `facts(other).failure` has the scope `capacity`, and `HANDLE_DEVICE_2`, found afterwards, is not tried.
  - `'drops a choice for a device that became the waiting phone'`: `choose(fixture, HANDLE_DEVICE)` during the try for the waiting phone gives the entry the state `next`; after the accept there is no further connect, `userFailure(fixture)` is `null` and the first phone is still searched for.
  - `'connects a chosen device after the try for the waiting phone failed'`: the same choice, then the try is refused as `unreachable`: one more connect to the device goes out, and accepting it as the first phone connects that phone.
  - `'tries nothing during a search for an unfinished phone'`: the `state` option of the fixture applies to all phones, so build the store with `createTestTrust` and `addPeer`: the first phone `pending` without an address, the second one `active` with one, and pass it as `trust`. The user's Connect on the first phone comes before the third failure of the second one, or the second one's own search starts. Assert that `chooseConnect` of the second phone is true, then a device is found: no connect to it.

- [ ] **Step 2: Run them:** `npx vitest run test/connector/automatic-tries.test.ts`. Expected: the new ones that need a second try fail.

- [ ] **Step 3: Implement** by design D4 to D6:

```ts
/** The phones that the open search may try a device for: the searched one, then those that wait. */
private wantedPhones(): readonly string[];   // replaces wantedPhone(); [] where it returned null
private stillChosen(peerId: string, deviceHandle: string): boolean;
/** True while a link that belongs to a phone uses this device. */
private isLinked(deviceHandle: string): boolean;  // usedBy() over the links in connectionPeerTargets
```

  `offerSearch` calls `this.trials.poke()` right after `phoneStates.wait(peerId); this.render();`. `render` passes `this.trials.states(<searched peer id>)` for a search for a phone, and an empty map otherwise.

- [ ] **Step 4: Run** `npx vitest run test/connector` and `npm run typecheck`. Expected: only `other-fails: keeps the session of the other phone while the first one fails` fails, with `no recorded answer to connect d000000000000001`; no type error.

- [ ] **Step 5: Commit** Tasks 1 and 2: `fix(extension): try a found phone for every lost phone in one search`.

### Task 3: The recorded case, the table and the documents (tasks.md 2.1 to 2.4)

**Files:**
- Modify: `test/connector/recorded-host.ts`, `test/device-matrix/coverage.json`, `../docs/device-runs.md`, `../docs/otp-07-connector.md`
- Test: `test/connector/recorded-host.test.ts`, `test/connector/recorded-endings.test.ts`, `test/device-matrix/affected.test.ts`

**Interfaces, produced:** `ReplayOptions.answeredAs?: Record<string, string>`: the request, as the replay's error names it, to the recorded request whose next answer it gets when its own answers are used up.

- [ ] **Step 1: Write the failing tests.** In `recorded-host.test.ts`, `'answers a request that the record does not have as the one that the test names'`: a made-up record in which the page's second connect to `HINT_A` has no line and `connect HINT_B` has two answers; with `answeredAs: { ['connect ' + HINT_A]: 'connect ' + HINT_B }` the second connect to `HINT_A` gets the second answer of `HINT_B` after its delay; without the option the run throws `no recorded answer to connect`.
  In `recorded-endings.test.ts`, the test of `other-fails` becomes:

```ts
it('other-fails: connects the phone that came back while the other one is searched for', async () => {
    const again = `connect ${handleOf('device-1')}`;
    const run = await RecordedRun.start(`${WINDOWS}/f4/other-fails`, {
        phoneAt: { 'address-3': 1, 'address-4': 0 },
        // The recorded page asked for this phone again only in a second search.
        answeredAs: { [again]: `connect ${handleOf('device-3')}` },
    });
    await run.until(run.time({ type: 'connect', platform_hint: 'address-1' }, 3));
    expect(row(run, 0).state).not.toBe('connected');
    expect(row(run, 1)).toMatchObject({ state: 'connected', connectionHandle: handleOf('connection-2') });
    // Before the first phone shares again.
    await run.until(run.time({ type: 'device_found', device_handle: 'device-2' }, 1, 'in') - 1000);
    expect(states(run)).toEqual(['searching', 'connected']);
    expect(await savedHint(run, 1)).toBe('address-3');
    await run.until(run.time({ type: 'disconnect' }, 2) - 1);
    expect(states(run)).toEqual(BOTH);
    expect(run.posts('start_scan')).toHaveLength(1);
});
```

  The `disconnect` with the number 2 is the first one that the user made: the page made the one before it.

- [ ] **Step 2: Run both files.** Expected: the two tests fail.
- [ ] **Step 3: Implement** `answeredAs` in `RecordedRun.answer`. Run both files again. Expected: pass.
- [ ] **Step 4: The table.** In `coverage.json` the row of `other-fails` gets the new test name and loses `"fault": 267`. In `docs/device-runs.md` add `- \`other-fails\`` between `one-phone-fails` and `page-reopened` of the automated list, which is in alphabetical order. In `affected.test.ts`, `'names a failing case with its issue and does not run it'` calls `affected` with a copy of `COVERAGE` whose rows of `other-fails` have `fault: 1` and expects `{ name: 'other-fails', issues: [1] }`; a new line in it expects `run([...]).covered` with the real table to contain `other-fails`.
- [ ] **Step 5: Run** `npx vitest run test/device-matrix`. Expected: pass.
- [ ] **Step 6: The page about the connector.** In `docs/otp-07-connector.md`, the item "A search for a paired phone tries the found devices itself" says: each device once per search for each phone; the searched phone first, then the phones that wait for their search; a try for a waiting phone shows on its own row, and the panel keeps speaking about the searched phone; so a foreign Veles phone can get one short connection for each lost phone.
- [ ] **Step 7: Commit:** `test(extension): replay the return of the second lost phone`.

### Task 4: Checks and device runs (tasks.md 3.1 to 3.4)

- [ ] **Step 1: Local checks**, those that do not depend on each other at the same time: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`; then `npm run build` and `npm run test:browser`; in the repository root `python3 -I verify/complexity/cli.py check` and `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: all pass.
- [ ] **Step 2: The devices.** Read `docs/device-runs.md` and the owner's answers in `brainstorm.md`. List the other task threads, and agree on the slot with each one that may use the phones or computers. Then `homepc ensure`, `homepc --host mac status`, and a lease on both computers.
- [ ] **Step 3: Which cases.** `npm run device-affected -- origin/master --computer windows`. At planning it gave `smoke`, `delivery`, `radio-search`, `radio-search-panel`, `kill-open`, `kill-scheduled` and `ambiguous-address`, about 11 minutes and 5 minutes of rehearsals. That is more than 5 minutes: the pull request says so. Add `other-fails` by hand, because it now counts as automated.
- [ ] **Step 4: Windows.** `npm run device-setup -- up --computer windows` puts this build and the test host in place; `down` undoes it after the runs (`test/device-matrix/setup.ts`). Rehearse the cases (`--rehearse`), then run them in one call of `npm run device-matrix -- <cases> <output folder> --computer windows`. Expected: exit code 0, `other-fails` clean.
- [ ] **Step 5: macOS.** The same with `smoke` and `other-fails` and `--computer macos`. The two computers use the same phones, so the runs follow each other.
- [ ] **Step 6: When a case fails,** find the cause with superpowers:systematic-debugging before any rerun. A fault of the product gets an automated test first. A case that cannot run because a device is away does not stop the change (owner's answer): name it in the record and in the pull request, and leave that acceptance item of the issue open.
- [ ] **Step 7: The record.** `docs/evidence/device-runs/lost-phone-returns.md`: commit, date, computers, each case with its result and seconds, and for `other-fails` the order of the connects with aliases. No serial, host name, address, fingerprint, account name or code. End the session (`homepc session end`, `homepc --host mac session end`) once no other thread uses the devices.
- [ ] **Step 8: Commit:** `docs: record the device runs of the returning phone`.
