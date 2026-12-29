Planning: detailed

# Recover after an old link refused the session: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a host kill with a connect in flight, both phones reconnect without a click and without wrong advice.

**Architecture:** The session manager tells a rejection by the phone (`preauth_reject`) from other failed handshakes. In an automatic attempt the first rejection of a phone on a port renews its cycle of three attempts and is not noted on the row. Everything else stays.

**Tech Stack:** TypeScript, vitest with an injected clock, the device matrix tool.

**Spec:** `design.md` (D1 to D5), `specs/` and `brainstorm.md` of this folder.

## Global Constraints

- Tests never sleep and never read the wall clock.
- A new function scores at most 15; listed functions get no worse: `python3 -I verify/complexity/cli.py show <files>`. `authenticateConnection` and `handleClose` are at 15, so they get no new branch.
- No new dependency. No new test file, so `scripts.test` in `web-extension/package.json` stays.
- `web-extension/test/device-matrix/cases/close-host-killed.json` stays byte for byte as it is.
- Text that the page shows stays as it is.
- Commits are Conventional Commits and end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Commands run in `web-extension/` unless a step says otherwise. Before the first one, in a new worktree: `npm ci`, and `./gradlew rustWasm` in the repository root.

## Review Focus

- The link ends in the same turn as the rejection: it still counts as a rejection. Test in Task 2.
- The user chooses Connect while the automatic attempt that gets rejected is in flight: the row shows the failure and the search starts, no hidden cycle runs. Test in Task 3.
- The user chooses Connect or Remove during the 5 seconds before the first new attempt: the cycle ends, and at most one connect is sent. Test in Task 3.
- The host is killed again after a renewal: the phone may be renewed once on the new port. Test in Task 3.
- The saved address stops answering after a renewal: three attempts about the address still drop it, although two attempts before the renewal were denied. Test in Task 3.

## Order and intermediate states

Tasks 1 and 2 add an outcome that nothing uses yet; all tests pass after each. Task 3 connects them and changes the behaviour. Task 4 needs Task 3's test name. Task 5 needs the built extension of Tasks 1 to 3.

---

### Task 1: A renewed cycle (tasks.md 1.1)

**Files:**
- Modify: `src/connector/reconnect.ts`
- Test: `test/connector/hints-reconnect.test.ts`

**Interfaces, produced:** `export type ReconnectOutcome = boolean | 'unproven' | 'renewed';`

- [ ] **Step 1: Write the failing tests** beside `'keeps the count through unproven attempts…'`, with its `setup(outcomes)` and `fire(clock, ms)`; the outcomes after the given ones are `false`:

```ts
it('starts the three attempts anew after a renewed one, the first after 5 s', async () => {
    const r = setup([false, false, 'renewed']);
    r.policy.schedule('peer:a', TARGET);
    for (const ms of [1_000, 2_000, 4_000]) await fire(r.clock, ms);
    expect(r.exhausted).toEqual([]);
    expect(r.policy.isScheduled('peer:a')).toBe(true);
    await fire(r.clock, RELEASE_DELAY_MS - 1);
    expect(r.attempts).toEqual([1, 2, 3]);
    await fire(r.clock, 1);
    for (const ms of [2_000, 4_000]) await fire(r.clock, ms);
    expect(r.attempts).toEqual([1, 2, 3, 1, 2, 3]);
    expect(r.exhausted).toEqual([['peer:a', TARGET]]);
});
```

  - `'ends a renewed cycle on cancel'`: outcome `'renewed'` for the first attempt, then `policy.cancel('peer:a')`, then 60 s: one attempt in all, no pending timer.

- [ ] **Step 2: Run** `npx vitest run test/connector/hints-reconnect.test.ts`. Expected: the first new test fails, because the cycle is exhausted.
- [ ] **Step 3: Implement** by design D1: in `settle`, `'renewed'` sets `entry.attempts = 0`, arms with `RELEASE_DELAY_MS` and notifies. Add one sentence about `renewed` to the comment at the top of the file, and say at `RELEASE_DELAY_MS` that after a killed host Windows can hold a link longer.
- [ ] **Step 4: Run** the file again. Expected: pass.
- [ ] **Step 5: Commit:** `refactor(extension): let a reconnect cycle start anew`.

### Task 2: The phone's rejection (tasks.md 1.2)

**Files:**
- Modify: `src/connector/sessions.ts`
- Test: `test/connector/sessions.test.ts`

**Interfaces, produced:**

```ts
export type SessionOpenResult =
    | { result: 'authenticated'; peerId: string }
    | { result: 'refused' }   // the phone sent preauth_reject during the handshake
    | { result: 'failed' };
```

- [ ] **Step 1: Write the failing tests** with `createManagerFixture`, `connectForSession`, `nextSend`, `ackSend` and `emitRecord`; the bytes come from `preauthReject()` of `src/pairing/frames.ts`:
  - `'tells a rejection by the phone from other failures'`: the phone answers the hello with `preauthReject()`; `opened` resolves to `{ result: 'refused' }`, and one `disconnect` is posted.
  - `'keeps a rejection when the link ends at once'`: the rejection and the `disconnected` event of the handle are emitted without a flush between them; `opened` resolves to `{ result: 'refused' }`.
  - The existing tests with an impostor and with a stale port keep `{ result: 'failed' }`.
- [ ] **Step 2: Run** `npx vitest run test/connector/sessions.test.ts`. Expected: the two new tests fail with `failed`.
- [ ] **Step 3: Implement** by design D3: `Session` gets `refused: boolean`, `false` at first. `handleRecord` sets it before it queues the record, when `session.phase === 'handshake'` and the record is the `preauth_reject` frame (type `FrameType.PREAUTH_REJECT`, three bytes). `terminate` settles with `refused` or `failed`.
- [ ] **Step 4: Run** `npx vitest run test/connector test/session` and `npm run typecheck`. Expected: pass; `connector.ts` compares only with `'authenticated'`, so nothing else changes.
- [ ] **Step 5: Commit:** `refactor(extension): tell a rejection by the phone from other failures`.

### Task 3: The page renews once (tasks.md 1.3, 1.4)

**Files:**
- Modify: `src/connector/phones.ts`, `src/connector/phone-connects.ts`, `src/connector.ts`, `../docs/otp-07-connector.md`
- Test: `test/connector/remembered-phones.test.ts`, `test/connector/automatic-tries.test.ts`, `test/connector/phones.test.ts`

**Interfaces:**
- Consumes: `'renewed'` of Task 1, `'refused'` of Task 2.
- Produces:

```ts
// phone-connects.ts: the failed ConnectOutcome gets
refused?: true;   // the phone rejected the session
// phones.ts, class PhoneStates
/** True once for each phone and port; the record of the cycle's attempts then starts anew. */
renewOnce(peerId: string): boolean;   // forgetPort() clears it
// connector.ts
private authenticateConnection(...): Promise<SessionOpenResult['result']>;
private connectAt(peerId, target, options?: {
    afterMs?: number; trial?: boolean;
    /** True when the caller dealt with the outcome, so that nothing is noted. */
    handled?: (outcome: ConnectOutcome) => boolean;
}): Promise<ConnectOutcome>;
private noteRun(peerId, outcome, options): void;
/** An automatic attempt met a link that the system kept from an earlier host or page. */
private isOldLink(peerId: string, outcome: ConnectOutcome): boolean;
private recoverPhone(target): Promise<ReconnectOutcome>;
```

- [ ] **Step 1: Write the failing tests** in `remembered-phones.test.ts`. The helper `rejectSession(fixture, request, handle)` emits `connected` with the request's `platform_hint` (without it the page has no address to wait for), reads and acknowledges the hello with `nextSend` and `ackSend`, emits `preauthReject()` as a record, flushes and answers the page's `disconnect` with `ackDisconnect`. A handle cannot be used twice on one port, so each link after a rejection gets a new one, `c000000000000003` and so on.

```ts
it('connects both phones after a killed host left their old links up', async () => {
    const fixture = await opened();
    await bothConnected(fixture);
    await die(fixture);
    await revive(fixture, 1_000);
    const handles = [HANDLE_CONNECTION, HANDLE_CONNECTION_2];
    for (const delay of [2_000, 4_000]) {
        for (const request of await nextTwo(fixture))
            await refuse(fixture, request, 'access_denied', 'connect_failed', 'fatal');
        await tick(fixture, delay);
    }
    const third = await nextTwo(fixture);
    for (const [n, request] of third.entries()) await rejectSession(fixture, request, handles[n]);
    for (const { state, note } of fixture.view.last.phones) {
        expect(state).toBe('reconnecting');
        expect(note ?? '').not.toContain('Remove');
    }
    await tick(fixture, RELEASE_DELAY_MS);
    // … accept both connects …
    expect(fixture.view.last.phones.map((row) => row.state)).toEqual(['connected', 'connected']);
    expect(posted(fixture, 'start_scan')).toEqual([]);
});
```

  `nextTwo` reads two connects with `nextConnect`. `revive` waits for the first connect as in the tests beside it. The order of the two phones' connects may differ from the rows, so accept each by its `platform_hint`.

  - `'shows the second rejection of a phone on one port'`: one phone; the first attempt is rejected, 5 s later the next one too: the note contains `could not be verified`, the third connect comes 5 s after the second rejection and not after 2 s, because the page closed that link itself; it is refused with `unreachable`, and the fourth follows 4 s later. After that is refused too, a search starts. Four connects in all.
  - `'counts a link that proves another phone'`: one phone; the first attempt ends as `impostor` of `search-harness.ts` does, with `HINT_A` as its `hint`: the note contains `could not be verified`, and the next connect comes when the usual 5 s after the page's own close have passed.
  - `'shows a rejection that answers a click'`: `connect_phone` while the automatic connect is in flight, more than 5 s after the port was ready; the rejection sets the note, a `start_scan` is posted, and `reconnect` has no cycle for the phone.
  - `'sends one connect for a click before the new attempt'`: after a rejection and 1 s, `connect_phone`; after 60 s with that connect unanswered there is exactly one more connect.
  - `'ends the new attempts when the phone is removed'`: after a rejection, `remove_phone` by the actions that `remove-phone.test.ts` uses; no further connect in 60 s.
  - `'renews once on each port'`: rejected on the first port, then `die` and `revive`: the first rejection on the new port leaves no note either.
  - `'forgets an address that does not answer after a rejection'`: `access_denied`, `access_denied`, a rejection, then three times `unreachable`: a search starts, and after its `scan_started` the saved address is gone (`savedHint` of `search-harness.ts`).

  In `automatic-tries.test.ts`, `'counts a rejected try of a search as failed'`: the found device's try is rejected; the entry shows `failed`, and the device is not tried again for this phone.
  In `phones.test.ts`, `renewOnce` is true, then false, true for another phone, and true again after `forgetPort()`; after `attempted` twice with `address`, a renewal and `attempted` three times with `address`, `endCycle` is true.

- [ ] **Step 2: Run** the three files. Expected: the tests about the renewal fail; the ones that state today's behaviour (another phone, click, search) pass already and guard it.
- [ ] **Step 3: Implement** by design D2 to D5. `authenticateConnection` returns `'failed'` where it returned `false` and `opened.result` at its end and in its failure branch, without a new branch. `isOldLink` needs `outcome.kind === 'failed'`, `outcome.refused`, `reconnect.hasCycle('peer:' + peerId)` and, last, `phoneStates.renewOnce(peerId)`. `noteRun` deletes `connectingTo` first in every case.
- [ ] **Step 4: Run** `npx vitest run test/connector` and `npm run typecheck`; in the root `python3 -I verify/complexity/cli.py show web-extension/src/connector.ts web-extension/src/connector/sessions.ts`. Expected: all pass, also the replay of `ambiguous-address`; no listed function got worse.
- [ ] **Step 5: The page about the connector.** In `docs/otp-07-connector.md`, the sentence "Reconnect is bounded at three attempts (1 s, 2 s, 4 s)" adds "renewed once after an old link refused the session". After the item about the 5 seconds: after a killed host Windows can keep the links up for longer; a connect then gets the old link, and the phone answers the new hello in its old session with `preauth_reject` and closes the link; so the first rejection of a phone on a port in an automatic reconnect shows no failure and starts the three attempts anew after 5 seconds; a second one shows the advice.
- [ ] **Step 6: Commit:** `fix(extension): reconnect after an old link refused the session`.

### Task 4: The table of the device cases (tasks.md 2.1)

**Files:**
- Modify: `test/device-matrix/coverage.json`
- Test: `test/device-matrix/affected.test.ts`

- [ ] **Step 1: Change the test** `'runs a case on the platform where its fault does not hold'`: it calls `affected` with a copy of `COVERAGE` in which each row of `close-host-killed` has `fault: 1, faultOn: 'windows'`, and keeps its three expectations. Add: with the real table, `run([H + '/src/winrt.rs']).runs[0].cases` contains `close-host-killed`.
- [ ] **Step 2: Run** `npx vitest run test/device-matrix`. Expected: the new line fails.
- [ ] **Step 3: The table.** In `coverage.json`, the row `the new host connects both phones` of `close-host-killed` loses `fault` and `faultOn` and gets the test `connects both phones after a killed host left their old links up` of `web-extension/test/connector/remembered-phones.test.ts`. The case keeps its row that needs a device, so the list in `docs/device-runs.md` does not change.
- [ ] **Step 4: Run** the folder again. Expected: pass.
- [ ] **Step 5: Commit:** `test(extension): expect the killed host case to pass on Windows`.

### Task 5: Checks and device runs (tasks.md 2.2 to 2.5)

- [ ] **Step 1: Local checks**, those that do not depend on each other at the same time: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`; then `npm run build` and `npm run test:browser`; in the root `python3 -I verify/complexity/cli.py check` and `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: all pass. The browser check may need the Docker image of the pinned Playwright version.
- [ ] **Step 2: The devices.** Read `docs/device-runs.md` and "Questions to the owner" in `brainstorm.md`. List the other task threads and agree on the slot with each one that may use the phones or the PC. Then `homepc ensure` and a lease.
- [ ] **Step 3: Which cases.** `npm run device-affected -- origin/master --computer windows`. With `phones.ts` and `sessions.ts` changed, expect at least `smoke`, `delivery`, `kill-open`, `kill-scheduled` and `ambiguous-address`. Add `close-host-killed` by hand; the change exists for it. When the time is above 5 minutes, the pull request says so.
- [ ] **Step 4: Run.** `npm run device-setup -- up --computer windows` puts this build in place; it must run again after every build. Rehearse all cases (`--rehearse`), `close-host-killed` three times, then run them in one call: `npm run device-matrix -- <cases> <output folder> --computer windows`. Expected: exit code 0, every case clean. In the log of `close-host-killed`, both phones connect without a click; when a rejection of 3 bytes is in the log, the row shows no advice to remove the phone.
- [ ] **Step 5: When a case fails,** find the cause with superpowers:systematic-debugging before any rerun. A fault of the product gets an automated test first. A case that cannot run is asked about, as `task-run` says.
- [ ] **Step 6: The records.** `docs/evidence/device-runs/host-killed-during-connect.md`: the cause with the table "The phones' trace" of `brainstorm.md`; commit, date, computer, each case with its result and seconds; the times of the connects and rejections in `close-host-killed`. `rehearsals.md` is the record of an earlier day and stays. In `case-seconds.json`, its Windows time as the README of the device matrix says. No serial, host name, address, fingerprint, account name or code.
- [ ] **Step 7: The devices afterwards.** `npm run device-setup -- down --computer windows`; `homepc session end` once no other thread uses the devices.
- [ ] **Step 8: Commit:** `docs: record the device runs after a killed host`.
