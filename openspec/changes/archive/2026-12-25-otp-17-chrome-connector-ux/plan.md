Planning: detailed

# OTP-17 Chrome Connector UX Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax. The change's apply phase chooses the executor; `brainstorm.md` records it.

**Goal:** The connector page shows the recent codes, connects the remembered phones by itself, pairs and removes phones, and copies a code on a click, while the toolbar badge shows how many codes are live.

**Architecture:** Session storage holds the live codes under one key that the page writes and the service worker sweeps. `ConnectorApp` keeps the native port, sessions and orchestration; new rules live in small modules (failure scope, phone directory, phone connects, pairing flow). The app hands plain facts to a pure view model, and a separate view writes them into the page by key.

**Tech Stack:** TypeScript, Chrome MV3 (`storage.session`, `alarms`, `action`, Web Locks), Vite, Vitest with injected clocks, playwright-core.

**Spec:** `proposal.md`, `design.md` (D1 to D9) and `specs/*/spec.md` in this folder; RFC section `### OTP-17`.

## Global Constraints

- Change nothing under `protocol/`, `rust/`, `native-bridge/` and `android/`. No new dependency. The only new permission is `alarms`.
- At most 5 codes for all phones; lifetime at most 600 s; clock set-back tolerance 2 000 ms; alarm at least 30 s ahead; lock wait 2 s; an expiry leaves storage and badge within 35 s.
- A code, merchant or amount appears only in page memory, on its card, in `chrome.storage.session` under `veles.history.v1`, and, after a click, in the clipboard. Never in a runtime message, log, diagnostic, error or test snapshot file.
- The typed pairing code is never in a `ConnectorAction`, view model, log, storage or error.
- No visible or announced text holds an installation id, a saved address or a native handle. Diagnostics keep the handles they show today.
- Tests never sleep and never read a real clock (`.agents/rules/repo-no-time-based-tests.md`).
- Every new function scores at most 15 on cognitive complexity; listed functions must not get worse. Run `python3 -I verify/complexity/cli.py show <files>` before a task and `… update` after a split or removal, and commit `verify/complexity/baseline.tsv` when it changed.
- New production texts avoid every string in `FORBIDDEN` of `web-extension/test/bundle.test.ts` ("Pairing code", "Phone to pair", "Reset identity", "Trust:" and the others).
- A new Vitest file is added to the `test` script in `web-extension/package.json` in the same task.
- Commits are `type(scope): description`. Paths are relative to `web-extension/` unless they start with `docs/`, `openspec/` or `verify/`; npm commands run in `web-extension/`.

**Before Task 1:** from the root run `./gradlew rustWasm`, then `npm ci` in `web-extension/`, then `npm test`. Expected: all pass. This is the baseline.

**Every task ends with** `npm run format:check`, `npm run typecheck`, `npm run lint`, `npm test` (all pass), then the commit named in its last step.

## Review Focus

- The user chooses Retry while the bridge works: its port had become ready, so the codes are cleared, and the phones reconnect and deliver them again (Task 9).
- A phone is removed while a native connect to it is on its way: the link that opens afterwards is closed and the phone does not come back (Task 11).
- A merchant name in Thai, with quotes or with `<b>`: the card shows it exactly, and it survives the storage round trip (Tasks 1, 13).
- Two phones deliver codes at the same moment while a storage write runs: both are stored, and the badge ends on the right count (Tasks 3, 4).
- The user clicks Copy on two cards quickly: only the last clicked card shows a result, and an old timer does not hide the newer result (Task 9).

## Dependencies and intermediate states

Tasks 1 to 3 add unused delivery code. Task 4 replaces the `ON` badge with the count: until Task 9 nobody sends `veles.history.changed`, so the badge is empty in between. Tasks 5 and 6 add unused connector modules, except that the policy gains results the app does not return yet and the hint source also returns phones whose activation is not mirrored. Task 7 switches recovery to one path and is the largest change of behaviour; Task 8 builds on its failure records. Tasks 9 to 11 add app actions that no control on the page triggers yet; from Task 9 on codes are stored, because the bootstrap passes the storage in that task. Task 12 adds the new view model fields next to the old ones; Tasks 13 and 14 make the page use them; Task 15 completes the bootstrap. The old page keeps working until Task 13. Tasks 16 and 17 need the finished page. The verify gate runs after every ticked task, so every task ends with all tests passing.

---

### Task 1 (tasks.md 1.1): Stored history format

**Files:**
- Create: `src/delivery/event-bounds.ts`, `src/delivery/history-store.ts`
- Modify: `src/delivery/records.ts` (import its bounds from `event-bounds.ts`; behaviour unchanged)
- Test: `test/delivery/history-store.test.ts`

**Interfaces — Produces:**

```ts
// event-bounds.ts: MAX_LIFETIME_SECONDS = 600, MAX_CODE_BYTES = 16, MAX_MERCHANT_BYTES = 64,
// MAX_AMOUNT_SCALE = 8, MAX_EVENTS = 5, CURRENCY = /^[A-Z]{3}$/, hasControlCharacter(text): boolean

// history-store.ts (imports only event-bounds and the type OtpEventRecord, so the worker loads no session code)
export const HISTORY_KEY = 'veles.history.v1';          // also the name of the Web Lock
export const WALL_STEP_TOLERANCE_MS = 2_000;            // history.ts imports it from here
export interface StoredEntry { event: OtpEventRecord; wallExpiry: number }
export interface HistorySnapshot { highestWall: number; entries: readonly StoredEntry[] }
export interface SessionArea {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(key: string): Promise<void>;
}
export type HistoryLock = <T>(operation: () => Promise<T>) => Promise<T>;
export function serializeHistory(snapshot: HistorySnapshot): unknown;
export function parseHistory(value: unknown): HistorySnapshot | null;
export function sweep(stored: HistorySnapshot | null, wall: number):
    { live: HistorySnapshot | null; count: number; earliest: number | null };
/** Reads and sweeps under no lock of its own; removes the key for a malformed value, and rewrites or removes it when the sweep dropped entries. */
export async function readLive(area: SessionArea, wall: number): Promise<ReturnType<typeof sweep>>;
/** Removes the key for an empty snapshot. */
export async function writeHistory(area: SessionArea, snapshot: HistorySnapshot): Promise<void>;
```

- [ ] **Step 1: Write the failing tests.** Use a fixture event with `receiptEpochSeconds: 2n ** 63n`, `amountMagnitude: 2n ** 60n`, code `00A1B2`, merchant `ร้าน "A" <b>`.

| Test | Assertion |
|---|---|
| round trip | `parseHistory(JSON.parse(JSON.stringify(serializeHistory(s))))` equals `s`, for 1 and 5 entries |
| rejects each malformation | `null` for: a non-object; a missing and an extra field at each of the three levels; `version` 2; six entries; the same phone and event id twice; an id that is not 32 lowercase hex characters; a `bigint` field `-1`, `01`, `1.0`, `` or 2^64; `remainingLifetime` 601 and 1.5; an empty code; a code of 17 bytes; a merchant of 65 bytes; a control character in code or merchant; scale 9; currency `thb`; a `wallExpiry` or `highestWall` that is not a safe non-negative integer; `wallExpiry - highestWall` 600 001 |
| the bound itself | `wallExpiry - highestWall` of 600 000 is accepted |
| sweep by expiry | entries expiring at 100 and 200 with `wall` 100: one live, `count` 1, `earliest` 200 |
| sweep after a step back | `highestWall` 10 000: `wall` 8 000 keeps everything, 7 999 gives `live` null and `count` 0 |
| nothing live | `live` null, `earliest` null |
| `readLive` cleans up | malformed value and nothing live: `remove(HISTORY_KEY)`; one of two expired: `set` with one entry; nothing dropped: no write |
| `writeHistory` empty | `remove`, no `set` |

- [ ] **Step 2: Run** `npx vitest run test/delivery/history-store.test.ts`. Expected: the module is missing.
- [ ] **Step 3: Implement.** Split `parseHistory` into `parseEntry`, `parseEvent` and `parseUnsigned64(text)` (`/^(0|[1-9][0-9]{0,19})$/` and at most 2^64 - 1). A live snapshot keeps the stored `highestWall`, raised to `wall`.
- [ ] **Step 4: Run Step 2 and `test/delivery/records.test.ts`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): add the stored format of recent codes`

### Task 2 (tasks.md 1.2): Snapshot, live entries and restore

**Files:** Modify `src/delivery/history.ts`; test `test/delivery/history.test.ts` (it has the `Clocks` helper).

**Interfaces — Consumes** `HistorySnapshot`, `StoredEntry`. **Produces** on `OtpHistory`:

```ts
export interface LiveEvent { event: OtpEventRecord; remainingMillis: number }
export interface RestoreMark { readonly generation: number; readonly phoneGenerations: ReadonlyMap<string, number> }
export function eventKey(event: OtpEventRecord): string;   // `${phoneInstallationId}:${eventId}`
mark(): RestoreMark;
/** False after a clear since the mark. `phones` are the ids whose events may show. */
restore(stored: HistorySnapshot | null, mark: RestoreMark, phones: ReadonlySet<string>): boolean;
snapshot(): HistorySnapshot;       // live entries only
live(): readonly LiveEvent[];      // order of entries()
```

- [ ] **Step 1: Write the failing tests.**

| Test | Assertion |
|---|---|
| restore keeps the lifetime | stored `wallExpiry` = wall + 100 000: `live()` gives 100 000 ms; after 100 000 ms on the monotonic clock alone, and in a second case on the wall clock alone, the event is gone |
| wall slightly behind | `wall` = `highestWall` - 1 000, `wallExpiry` = `highestWall` + 5 000: remaining 5 000, not 6 000 |
| pulled before the restore | event merged with 50 s, stored with 100 s left: 50 s; stored with 20 s left: 20 s |
| pulled after the restore | restored with 100 s, merged with 600: 100 s |
| clear since the mark | `restore` returns false and nothing shows |
| phone removed since the mark | only the other phone's event shows |
| unknown phone | its event does not show |
| limit | three merged and four restored: the five that expire last |
| one change | a restore that adds events calls `onChange` once; a restore of null never |
| snapshot | after an expiry it holds the live entries only, and `parseHistory(serializeHistory(snapshot))` equals it |

- [ ] **Step 2: Run** `npx vitest run test/delivery/history.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** Move "drop the ones that expire first, arm, notify" out of `merge` into a private method that both use. `restore` raises `highestWall` to the stored value; the entry expires at `monotonic + remaining` and at `wallExpiry`. `remainingMillis` is the smaller of both rests.
- [ ] **Step 4: Run Step 2.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): restore recent codes without extending them`

### Task 3 (tasks.md 1.3): Mirror to session storage

**Files:** Create `src/delivery/history-mirror.ts`; test `test/delivery/history-mirror.test.ts`.

**Interfaces — Produces:**

```ts
export interface HistoryPorts { area: SessionArea; lock: HistoryLock; notify(): void }
export class HistoryMirror {
    constructor(deps: HistoryPorts & { history: Pick<OtpHistory, 'mark' | 'restore' | 'snapshot'>; wall(): number });
    /** Never rejects. A rejected `phones()` counts as no known phone. */
    load(phones: () => Promise<ReadonlySet<string>>): Promise<void>;
    changed(): void;
    stop(): void;
}
```

- [ ] **Step 1: Write the failing tests** with an in-memory area whose calls can be held by `deferred()` from `test/connector/session-harness.ts`.

| Test | Assertion |
|---|---|
| nothing before the load ended | `changed()` during a held read writes nothing; after the load exactly one write with the current snapshot |
| clear during the load | history cleared while `phones()` is held: at the end the key is gone and the history is empty |
| unknown phones | stored events of a phone that `phones()` does not return leave the store |
| `phones()` rejects | history and store are empty, `load` resolves |
| joined writes | three `changed()` during one held write lead to exactly one more write, with the last state |
| empty history | the key is removed, not set |
| notification | `notify` is called after each finished write, not before |
| failed `set` | one `remove` attempt, then `notify`; the next `changed()` writes again; nothing is thrown |
| failed read | treated as nothing stored; the write after the load follows |
| stolen lock | the lock rejects with a `DOMException` named `AbortError` during a write: no `remove`, `notify` is called |
| `stop()` | a later `changed()` and an unfinished load write nothing, remove nothing and do not notify |

- [ ] **Step 2: Run** `npx vitest run test/delivery/history-mirror.test.ts`. Expected: the module is missing.
- [ ] **Step 3: Implement.** `load` takes the mark before its first await and reads through `lock(() => readLive(area, wall()))`. A `dirty` flag and one running promise join the writes.
- [ ] **Step 4: Run Step 2.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): keep recent codes in session storage`

### Task 4 (tasks.md 1.4): Badge and clean-up in the worker

**Files:**
- Create: `src/background/history-badge.ts`; test `test/background-history-badge.test.ts`
- Modify: `src/background/lifecycle.ts`, `src/background/services.ts`, `src/manifest.ts`, `src/connector.ts` (delete `stopStatus` and the `veles.lifecycle.status` message)
- Modify tests: `test/background-lifecycle.test.ts`, `test/background-services.test.ts`, `test/smoke.test.ts`, `test/manifest-guard.test.ts`, `test/bundle.test.ts`

**Interfaces — Produces:**

```ts
export const BADGE_OWNER_KEY = 'veles.history.badge-owner';
export const EXPIRY_ALARM = 'veles.history.expiry';
export interface HistoryBadgeApi {
    area: SessionArea; lock: HistoryLock; wall(): number;
    setBadge(text: string, title: string): Promise<void>;   // calls setBadgeText and setTitle in one task, without tabId
    setAlarm(when: number | null): Promise<void>;           // null clears it
}
export class HistoryBadge {
    changed(tabId: number, admit: () => Promise<boolean>): Promise<boolean>;
    expired(): Promise<void>;
    ended(tabId: number): Promise<void>;
}
export interface StealableLocks { request(name: string, options: LockOptions, callback: () => Promise<unknown>): Promise<unknown> }
export function stealingLock(locks: StealableLocks, timers: { setTimeout; clearTimeout }): HistoryLock;  // 2 000 ms, then steal
```

`LifecycleApi.badge` becomes `ended(tabId: number): Promise<void>`; `status()` is deleted. New runtime message `{ type: 'veles.history.changed', token }`; its answer is `{ ok: boolean }`.

- [ ] **Step 1: Write the failing badge tests** with an injected area, clock and recorded calls.

| Test | Assertion |
|---|---|
| count | two live codes: badge `2`, title `Veles OTP: 2 recent codes`; one: `1`, `Veles OTP: 1 recent code`; none: empty and `Veles OTP`, alarm null |
| alarm time | earliest expiry in 100 s: that time; in 5 s: now + 30 000 |
| refused | `admit` false: no badge, and a recorded owner with this tab id is forgotten; another recorded owner stays |
| `expired()` with an owner | one of two codes expired: store has one, badge `1`, next alarm |
| `expired()` without an owner | store swept, next alarm set, badge untouched |
| `ended` of the owner | badge and title cleared, owner forgotten, store unchanged |
| `ended` of another tab | no call of `setBadge`, owner unchanged |
| `ended` while `changed` is held at each of its awaits (admit, owner write, lock, alarm) | the last badge is empty and no owner is recorded; `admit` answers false from the moment of `ended` |
| `ended` while `expired` is held | the last badge is empty |
| `ended` of another tab while `changed` is held | the badge ends on the count |
| two quick `changed` | the badge ends on the newer count |
| damaged store | key removed, badge empty |
| `stealingLock` free lock | the operation runs, no steal request |
| `stealingLock` held lock | after 2 000 ms on the injected timer the operation runs through a request with `steal: true`; it runs once |

- [ ] **Step 2: Change the worker tests.** In `background-lifecycle.test.ts` replace the two tests around the `ON` badge (lines 45 and 136) by: `invalidate` calls `ended(id)` synchronously before any storage await; `activate`, `invalidate` and an accepted `end` call it once each; a refused `end` never. In `background-services.test.ts` add alarms, `setTitle`, `storage.session.remove` and lock mocks to `rig()` and test: `veles.history.changed` with a valid token sets the badge without `tabId`; with an extra field or a foreign sender it answers `{ ok: false }`; frozen, discarded, removed and replaced owner tabs clear the badge at once; another tab's removal does not; the alarm listener ignores other alarm names; `veles.lifecycle.status` is unknown. The permission lists in `smoke.test.ts` and `manifest-guard.test.ts` become `storage, nativeMessaging, offscreen, clipboardWrite, alarms`.
- [ ] **Step 3: Run** `npx vitest run test/background-history-badge.test.ts test/background-lifecycle.test.ts test/background-services.test.ts test/smoke.test.ts test/manifest-guard.test.ts`. Expected: the new tests fail.
- [ ] **Step 4: Implement `HistoryBadge`** after design D2. The part that decides the races:

```ts
// ended(tabId): this.epoch += 1 comes first, with no await before it; the clean-up promise is added to
// this.ending until it settles and does not wait for the queue.
// changed and expired run in the queue. One pass:
//   const epoch = this.epoch; …checks, sweep, alarm…;
//   if (epoch !== this.epoch) start over; else setBadge(…) in the same task.
// expired awaits all of this.ending before it reads the owner, inside the pass.
```

`services.ts` passes `crypto`-free ports: `api.storage.session`, `navigator.locks`, `api.action`, `api.alarms`. It registers `api.alarms.onAlarm` in the first turn, like the other listeners.
- [ ] **Step 5: Run Step 3, then `npm run build` and `npm run test:bundle`.** The chunk list in `bundle.test.ts` gets the new shared chunk by its base name (`history-store`, or the name Rollup gives it). Assert there too that `background.js` and the chunks it imports hold no `veles_crypto`.
- [ ] **Step 6: Commit** `feat(web-extension): show the number of live codes on the badge`

### Task 5 (tasks.md 2.1): Failure scope and reconnect policy

**Files:** Create `src/connector/failure-scope.ts`; modify `src/connector/reconnect.ts`; tests `test/connector/failure-scope.test.ts`, `test/connector/hints-reconnect.test.ts`.

**Interfaces — Produces:**

```ts
export type FailureScope = 'address' | 'occupied' | 'bluetooth' | 'phone' | 'bridge';
export function connectFailureScope(failure: FailureLike, target: 'address' | 'device'): FailureScope;
export function isBluetoothFailure(failure: FailureLike | null): boolean;   // scan_failed and connect_failed

// reconnect.ts
export type ReconnectOutcome = boolean | 'unproven';
export type ReconnectAttemptHandler = (attempt: ReconnectAttempt) => ReconnectOutcome | Promise<ReconnectOutcome>;
// ReconnectPolicyDeps gets onExhausted?: (key: string, target: ReconnectTarget) => void
schedule(key: string, target: ReconnectTarget, options?: { firstDelayMs?: number }): boolean;
statusFor(key: string): { attempts: number; scheduled: boolean; inFlight: boolean; exhausted: boolean };  // all zero or false without an entry
```

- [ ] **Step 1: Write the failing tests.** `failure-scope.test.ts` is one table with every code and stage of the design D4 table, plus: `busy` at another stage, `timeout`, `cap_exceeded` and `send_failed` are `bridge`; `unknown_handle` is `phone` for a device and `bridge` for an address; an unknown stage of `connect_failed` is `phone`. Policy tests:

| Test | Assertion |
|---|---|
| first delay | `firstDelayMs: 0` fires at 0 ms; the later delays stay 2 000 and 4 000 |
| unproven keeps the count | attempt 1 returns `'unproven'`: no timer; `schedule` again: the next attempt after 2 000 ms has number 2; after the third loss the key is exhausted and `schedule` returns false |
| loss during an attempt | `schedule` while in flight, then `'unproven'`: treated as failed, the next timer runs |
| `noteSuccess` after unproven | the next `schedule` starts at attempt 1 |
| exhausted callback | called once with key and target after the third failure, also when the third loss follows `'unproven'`; not after `cancel`, `discard`, `suppress` or `dispose` |
| status | an unproven entry counts neither as `scheduled` nor as `inFlight`; `statusFor` gives it `attempts` 1 and `exhausted` false, and other keys do not change it |

- [ ] **Step 2: Run** `npx vitest run test/connector/failure-scope.test.ts test/connector/hints-reconnect.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** The entry gets the state `'waiting'` and a flag `lost`. `schedule` on a waiting entry arms `RECONNECT_DELAYS_MS[attempts]` or exhausts it. The callback runs after `notify`, in its own `try`.
- [ ] **Step 4: Run Step 2.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): tell connect failures apart by what they affect`

### Task 6 (tasks.md 2.2): Phone directory and one connect per phone

**Files:** Create `src/connector/phone-directory.ts`, `src/connector/phone-connects.ts`; modify `src/connector/hints.ts`; tests `test/connector/phone-directory.test.ts`, `test/connector/phone-connects.test.ts`, `test/connector/hints-reconnect.test.ts`.

**Interfaces — Produces:**

```ts
export class PhoneDirectory {
    constructor(read: () => Promise<PeerSummary[]>, onChange: () => void);
    readonly phones: readonly PeerSummary[];          // the last successful read, sorted by creation time, then id
    find(peerId: string): PeerSummary | undefined;
    /** Joins calls made during a read into one following read; resolves after a read that began after the call. Rejects when that read failed. */
    refresh(): Promise<readonly PeerSummary[]>;
}
export function isActiveFamily(state: string): boolean;     // 'active' | 'active_activation_pending'
export function shortFingerprint(hex: string): string;      // '3d9f07b2c41a…' -> '3D9F 07B2 C41A'

export type ConnectOutcome =
    | { kind: 'connected' }
    | { kind: 'failed'; scope: Exclude<FailureScope, 'occupied'>; failure: FailureLike }
    | { kind: 'stale' };
export type ConnectAttempt = () => Promise<ConnectOutcome | { kind: 'occupied'; failure: FailureLike }>;
export class PhoneConnects {
    constructor(timers: { setTimeout; clearTimeout });
    /** Joins the connect in flight for this phone. Waits 1 000 ms after `occupied`, at most five times, then fails with scope `phone`. */
    run(peerId: string, attempt: ConnectAttempt): Promise<ConnectOutcome>;
    inFlight(peerId: string): boolean;
    /** Port loss or page end: every run ends as `stale` and is forgotten at once; a late result of an old attempt is ignored. */
    stop(): void;
}
```

`TrustRepositoryReader` becomes `{ peers(): Promise<readonly (TrustPeerRecord & { state: string })[]> }`; `repositoryHintSource` filters by `isActiveFamily`. `ChromeTrustRepository.activePeers()` stays as it is.

- [ ] **Step 1: Write the failing tests.** Directory: two `refresh()` during a held read cause one more read; the first call resolves with the first read; a failed read keeps the old list and rejects; without `refresh()` the clock can advance ten minutes and nothing reads. `shortFingerprint` equals `fingerprintDisplay` of `src/pairing/enrollment.ts` for the same 32 bytes. Connects: a joined call gets the same outcome and the attempt runs once; two phones run side by side; `occupied` four times, then connected: four waits of 1 000 ms; `occupied` six times: five waits, then `{ kind: 'failed', scope: 'phone' }`; `stop()` during a wait gives `stale` and no later attempt; `stop()` during a held attempt gives `stale`, and `run` for the same phone then starts a new attempt; an attempt that throws gives `failed` with `synthesizeInternal('connect')` and scope `bridge`. Hints (replaces `calls only activePeers …`): only `peers()` is called; states `active` and `active_activation_pending` with an address are returned, `pending` is not.
- [ ] **Step 2: Run** the three files. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run Step 2 and `test/trust.test.ts`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): track phones and their connects one by one`

### Task 7 (tasks.md 2.3): Remembered phones connect by themselves

**Files:**
- Create: `src/connector/phones.ts`; test `test/connector/remembered-phones.test.ts`
- Modify: `src/connector.ts`, `src/connector/view-model.ts` (context only), `test/connector/session-harness.ts`, `test/connector/connector-app.test.ts`, `test/delivery/connector-pull.test.ts` and the other tests that build `ConnectorApp` themselves

**Interfaces — Consumes** Tasks 5 and 6. **Produces:**

```ts
// phones.ts: facts without wording; Task 12 turns them into rows
export interface PhoneFailure { scope: 'address' | 'phone'; failure: FailureLike; inARow: number }
export interface PhoneFacts {
    peerId: string; label: string; fingerprint: string; record: string;   // fingerprint is shortFingerprint
    connectionHandle: string | null; sessionFull: boolean;
    connecting: boolean; reconnecting: boolean; searching: boolean; removing: boolean;
    chooseConnect: boolean;                                                // a search could not start by itself
    failure: PhoneFailure | null;
}
// ConnectorApp
phoneFacts(): readonly PhoneFacts[];
```

`ViewModelContext` gets `phones?: readonly PhoneFacts[]`, unused until Task 12. The harness exports `manualTimers(clock)`: the clock's timers with a `setTimeout` that ignores delay 0, so that tests about other things see no connect by itself. `createAppFixture` uses it unless `automatic: true` is given. Every other test that builds `ConnectorApp` with an injected clock itself (find them with `grep -ln 'new ConnectorApp' -r test`; among them `connector-app`, `revocation-integration` and `integration`) uses it too. Its option `extraHints?: string[]` gives the extra phones an address. `addPeer` with state `pending` writes `pendingContext` (the id of the repository's owner, which the harness then has to keep) and `pendingSince` (the clock value), because the repository rejects a pending record without them.

- [ ] **Step 1: Write the failing tests** (`automatic: true`, two phones with addresses unless stated).

| Test | Assertion |
|---|---|
| page is opened | after `ready` and two rounds of `advance(0)` and `flush()` (the first timer only schedules the second) two `connect` posts with the two addresses; both handshakes and pulls complete without an action |
| activation not mirrored | a phone in `active_activation_pending` with an address connects too |
| pending record | no connect is posted for it |
| three attempts | `connect_failed`/`unreachable` three times at 0, 2 000 and 4 000 ms, then none; the other phone connects and pulls meanwhile |
| failure stays on the phone | after a phone failure `phase` is `ready`, `view.last.error` is null, `search` works, and `phoneFacts()` holds the failure with `inARow` 1 |
| fatal phone failure | `device_lookup` marked `fatal`: the same as above |
| Bluetooth off | `connect_failed`/`radio_off`: the page-wide failure, no entry on the phone; when the next attempt connects, `error` is null and `phase` is `ready` |
| bridge failure | `timeout`: the page-wide failure as today |
| a success resets | two failures, then connected: `failure` null, and a later loss starts at attempt 1 |
| link lost | the phone reconnects by its cycle; the other phone's facts do not change |
| user disconnected | no connect after a host restart; after a user connect and a new loss it reconnects |
| pull failed | the same hold-back after a failed pull |
| host dies during every connect | `ready`, `connect`, port loss, repeated: 4 ports in all, then `Reconnect stopped after 3 of 3 attempts.` and Retry enabled |
| bridge status text | null after one `unproven` host attempt while the port is open, and null after an exhausted `peer:` cycle; `Reconnect stopped after …` only when the `host` cycle is exhausted |
| allowance renewed | the host dies after one phone authenticated: the next loss starts at attempt 1; the same after a user `search` started, and after `advance(60_000)` of an open port; not after 59 999 |
| port loss during a wait for an occupied link | no later connect on the new port from the old run |
| stale connect | the port is replaced while a connect is unanswered: its late link is not used |

- [ ] **Step 2: Run** `npx vitest run test/connector/remembered-phones.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement in `ConnectorApp`**, with these methods and state, each at most 15:

| Member | Rule |
|---|---|
| `armRemembered()` | called at the end of `acceptReady`; one injected timer of 0 ms that calls `connectRemembered()`; cancelled by a port close and by `dispose` |
| `connectRemembered()` | reads `trustSource.activePeers()`; schedules `peer:<id>` with `firstDelayMs: 0` for each phone that is not connected, not connecting and not in `heldBack` |
| `connectAt(peerId, target)` | `PhoneConnects.run` around `controller.connect` and `authenticateConnection`; maps the result with `connectFailureScope`; drops a link that no longer belongs to the port and session token, as `attemptRecovery` does today |
| `noteOutcome(peerId, outcome)` | keeps or clears `phoneFailures`; `connected` also calls `markReady()`, so an earlier Bluetooth failure leaves the page; scopes `bluetooth` and `bridge` go to `applyFailure` |
| `attemptRecovery` | key `host`: `ensureHostReady`, then `'unproven'`; key `peer:`: `connectAt`; key `connection:` keeps today's search |
| `scheduleAutomaticRecovery` | a lost phone gets a `peer:` cycle only when it has a saved address and is not held back; without an address it gets no cycle and shows as not connected, and from Task 8 on `offerSearch(peerId)` runs instead |
| `proveHost()` | `reconnect.noteSuccess('host')`; called on authentication, on a started scan that the user asked for, and by a 60 000 ms timer that `acceptReady` starts only while a `host` cycle exists |
| reconnect context | `render` fills it from `statusFor('host')`, not from the totals of all keys; `ReconnectView` gets `exhausted`, and the text "stopped after" depends on it |
| `heldBack` | replaces `suppressedPeerIds` and `userDisconnectSeen`; filled by `runDisconnect` and `onPullFailed`, emptied by a user connect that succeeded |

`authenticateConnection` no longer calls `applyFailure` for a known peer; its callers decide. A link that disappears while its own connect runs schedules nothing in `handleChange`. `onPullFailed` records a phone failure instead of the page-wide one. `chooseReconnectTarget` and its tests are deleted, because nothing uses it any more.
- [ ] **Step 4: Change the old tests to the new path.** In `connector-app.test.ts`: 1018 keeps its bound; 1056, 1078, 1332, 1391 and 1424 assert the `unproven` count and `peer:` cycles instead of a connect or scan by the host cycle; 1185 asserts that nothing is connected or scanned after a user disconnect; 1251 and 1557 follow the new attempt. `setup()` gets the option `automatic` too: 1078, 1251, 1332, 1424 and 1557 use the live timers, because phones connect through the zero-delay timer there; 1056 and 1391 keep `manualTimers`. The last part of 1078, the loss of a phone without an address, asserts no scan in this task. In `connector-pull.test.ts` the failed pull is asserted on `phoneFacts()`. Weaken no assertion about replay, stale links or the bound of three.
- [ ] **Step 5: Run `npm test`.** Expected: PASS. Run the complexity `show` for `connector.ts`; `update` when `attemptRecovery` or `scheduleAutomaticRecovery` got simpler.
- [ ] **Step 6: Commit** `feat(web-extension): connect remembered phones when the bridge is ready`

### Task 8 (tasks.md 2.4): Search for a phone

**Files:** Modify `src/connector.ts`, `src/connector/view-model.ts` (context only), `test/connector/session-harness.ts`, `test/connector/connector-app.test.ts` (1078 now asserts the immediate search for the lost phone) and every other test that loses a phone without an address: it expects and answers the `start_scan`; test `test/connector/phone-search.test.ts`.

**Interfaces — Produces:**

```ts
export type SearchTarget = { kind: 'phone'; peerId: string } | { kind: 'pair' };
// ConnectorAction gets: { type: 'connect_phone'; peerId: string } | { type: 'close_search' }
// ViewModelContext gets: searchTarget?: SearchTarget | null; searchByUser?: boolean; userFailure?: { peerId: string; failure: FailureLike; chosen: boolean } | null
// chosen: true only when the device was chosen in the search. Cleared by the next user action, a successful connect of
// that phone, close_search, removal and reset
```

- [ ] **Step 1: Write the failing tests.**

| Test | Assertion |
|---|---|
| Connect at the saved address | one `connect` with the address; success clears the failure and lifts the hold-back |
| stale address | Connect, `unreachable`: the address is gone from the trust store, `start_scan` is posted, target is the phone; `device_found`, choose it: `connect` with the device; after authentication the new address is stored, the target is null and the scan is stopped |
| failure that is not about the address | `authentication_failed` or `resource_in_use`: the search opens and the address stays |
| no saved address | Connect posts `start_scan` at once |
| wrong device | authentication fails: `userFailure` names the phone with `chosen` true, the target and the scan stay, the store is unchanged |
| not verified at the saved address | `chosen` is false, and the search opens; a later successful connect sets `userFailure` null |
| Connect joins | Connect while the automatic connect is in flight: no second post; its failure opens the search |
| Connect stops the cycle | Connect between two automatic attempts: one attempt now, no timer later |
| three automatic address failures | address dropped, search for that phone starts, `searchByUser` false |
| mixed automatic failures | two address failures and one `phone` failure: the address stays, the search starts |
| Bluetooth off three times | address stays, no scan, no target |
| second phone exhausted | a search for phone A runs: it stays, phone B has `chooseConnect` true |
| pairing or plain search runs | no change of target; `chooseConnect` true |
| Connect for B while A is searched | target B; no second `start_scan`; the chosen device connects as B |
| Connect during a pairing | refused, nothing posted |
| no address when the bridge becomes ready | its search starts; with two such phones the first in directory order is searched, the other has `chooseConnect`; a held-back or `pending` phone starts none |
| lost phone without an address | its link ends: no `peer:` cycle, the search for it starts |
| unfinished phone | record `pending`: Connect scans; the chosen device is opened with its id; when the phone knows this computer the record becomes active without a code; when it refuses, `userFailure` names the phone and the record stays |
| close | `close_search` clears the target and posts `stop_scan` |
| scan refused | `scan_failed`/`radio_off`: page-wide failure, target null |
| old actions | `search` and `connect` without a target behave as in `connector-app.test.ts` |

- [ ] **Step 2: Run** `npx vitest run test/connector/phone-search.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `runConnectPhone(peerId)`, `openSearch(target, byUser)`, `offerSearch(peerId)` (from the exhausted callback, from `connectRemembered` and for a lost phone without a saved address), `runSearchChoice(deviceHandle)` and `closeSearch()`. A phone has "no saved address" when it is in the active family in the directory and not in `trustSource.activePeers()`; `PeerSummary` does not say it. Tests that mock `activePeers` as empty therefore need their other phones held back or the timers of `manualTimers`. Collect the scopes of the attempts of one cycle per phone, and drop the address only when there are three and all are `address`. `forgetHint` failures are ignored, because the store reports its own. The test of an unfinished phone needs `et` in the looked-up phone and an `ActivationEngine` as handler: give `createAppFixture` an option `activation: true` that wires both as the fixture in `revocation-integration.test.ts` does.
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): search for a phone that does not answer`

### Task 9 (tasks.md 2.5): Codes in the app and manual copy

**Files:** Modify `src/connector.ts`, `src/connector/view-model.ts` (context and `codeRow` input), `test/connector/session-harness.ts`, `test/delivery/connector-pull.test.ts`, `test/connector/view-model.test.ts` (its test of `codes`, line 432); test `test/connector/codes.test.ts`.

**Interfaces — Produces:**

```ts
// ConnectorAppDeps gets: codes?: HistoryPorts; copyText?: (text: string) => Promise<void>
// ConnectorAction gets: { type: 'copy_code'; key: string }
export type CopyState = { key: string; result: 'copied' | 'failed' } | null;
export type Notice = { kind: 'code_expired' } | { kind: 'removal_unconfirmed'; label: string } | { kind: 'reset_failed' };
// ViewModelContext: codes?: readonly LiveEvent[]; codesLoaded?: boolean; copy?: CopyState; notice?: Notice | null; trustStatus?: TrustStatus
// ConnectorApp: stopCodes(): void   — HistoryMirror.stop(), for the end-of-page handler
```

- [ ] **Step 1: Write the failing tests.** The fixture gets `codes` (in-memory area) and `copyText` options.

| Test | Assertion |
|---|---|
| missing host | stored live code of a known phone: it is in the view model although the port ended with `missing_host`, and after `retry` too |
| before the bridge answers | the code is in the view model while `hello` is unanswered |
| new code is stored | after a pull the area holds it and `notify` was called |
| ready port closes | unexpected end, `shutdown` and `retry` of a ready port: history and area empty |
| port that never became ready | codes stay |
| revoke, removal, reset | only that phone's codes leave history and area; a reset empties both |
| reset while the load is held | both are empty afterwards |
| trust store unreadable at start | both are empty |
| phone disconnects | the code stays |
| page ends | `stopCodes()` then `dispose()`: the area still holds the codes |
| copy | `copyText` gets exactly `00A1B2` before the first await of the action; `copy` is `{ key, result: 'copied' }`; null after 5 000 ms |
| copy fails | a rejection and a synchronous throw: `failed`; history, connection and `error` unchanged |
| copy of an expired code | the clock passed the lifetime: `copyText` not called, `notice` is `code_expired` for 5 000 ms |
| two quick copies | the second key shows its result for its own full 5 000 ms |
| late copy result | the first of two copies resolves last: the second card keeps its result |
| pull alone | `copyText` never called |
| tick | with a live code a render follows every 10 000 ms; with none no timer is left |

- [ ] **Step 2: Run** `npx vitest run test/connector/codes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `start()` starts `mirror.load(...)` before `restartHost` and does not wait for it; `phones` is `directory.refresh()` filtered by `isActiveFamily`. A flag `portWasReady`, set in `acceptReady` and cleared in `handleClose`, decides the clearing; `this.ready` cannot, because a restart empties it first. Reading the phones at the start creates the installation identity on a first run: change the comment in `start()` that says otherwise. The bootstrap passes `chrome.storage.session`, `navigator.locks` and a `notify` that sends `veles.history.changed` with the token, and calls `app.stopCodes()` as the first statement of its end-of-page handler after `ended = true`.
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): keep codes over a reload and copy one on request`

### Task 10 (tasks.md 2.6): Pairing flow

**Files:** Create `src/connector/pairing-flow.ts`; modify `src/connector.ts`, `src/pairing/link.ts`, `test/connector/session-harness.ts`; tests `test/connector/pairing-flow.test.ts`, `test/connector/pairing-app.test.ts`, `test/pairing/client-machine.test.ts`.

**Interfaces — Produces:**

```ts
export type PairingView =
    | { step: 'closed' } | { step: 'choose' }
    | { step: 'code'; device: string; invalid: boolean }
    | { step: 'running'; device: string }
    | { step: 'paired'; label: string; fingerprint: string }
    | { step: 'failed' };
export class PairingFlow {
    readonly view: PairingView; readonly deviceHandle: string | null; readonly open: boolean;
    start(): void; choose(handle: string, label: string): void;
    /** True for exactly six ASCII digits in step `code`; else marks the entry invalid. Does not keep the text. */
    accept(code: string): boolean;
    paired(label: string, fingerprint: string): void; fail(): void; close(): void;
}
// PairingLink: completedPeerId(): string | undefined
// ConnectorAction gets: { type: 'open_pairing' } | { type: 'close_pairing' }
// ConnectorApp: submitPairingCode(code: string): Promise<void>
// ViewModelContext gets: pairing?: PairingView
```

- [ ] **Step 1: Write the failing tests.** Flow: each step and each refused transition; `12345`, `1234567`, `12345a`, `１２３４５６` and an empty text are refused. Link: `completedPeerId()` is undefined before the activation completed and after a failure, and stays set after the link stopped. App, with the scripted phone of `test/pairing/enrollment-harness.ts` as `revocation-integration.test.ts` line 1472 uses it:

| Test | Assertion |
|---|---|
| open | target `pair`, `start_scan` posted; choosing a device posts nothing and gives step `code` |
| invalid entry | nothing posted, `invalid` true |
| success | step `paired` with the label and the fingerprint of the trust record; the directory holds the phone; the page connects with the same device handle and pulls |
| link still being released | `busy`/`already_connected` twice, then connected: two waits, no `error` |
| first connect fails | step stays `paired`; the phone's facts hold the failure |
| lifted hold-back | a phone that was held back and is paired again reconnects after a loss |
| wrong code, timeout, lost link, phone already listed | step `failed`, no phone added; `open_pairing` starts again |
| cancel at `choose`, `code` and `running` | step `closed`, no pending record left, scan stopped |
| port loss while running | step `failed`; the pending record stays, as today |
| `open_pairing` during a search for a phone | the scan is reused, target `pair` |
| code stays out | after success and after failure: no rendered model, diagnostic entry, thrown error, console call or storage value contains the typed code (a JSON scan of all of them) |

- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement.** `startPairing()` keeps its contract for the debug panel; only the flow's attempt reacts to `onEnded`. A failure of the flow does not become the page-wide failure: give the internal start an option for it, so that the debug panel keeps today's report. `startPairing` also passes `clock: deps.monotonic` to `PairingLink.start` (default as today), and the fixture gives the app `setInterval` and `clearInterval` on its clock, so that the timeout test advances the clock and waits for nothing.
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): pair a phone from the connector page`

### Task 11 (tasks.md 2.7): Remove a phone, reset unreadable trust

**Files:** Modify `src/connector.ts`; test `test/connector/remove-phone.test.ts`.

**Interfaces — Produces:** `ConnectorAction` gets `{ type: 'remove_phone'; peerId: string } | { type: 'reset_pairing' }`.

- [ ] **Step 1: Write the failing tests.**

| Test | Assertion |
|---|---|
| connected phone answers | removal record sent; phone, codes and row are gone; no notice |
| connected phone does not answer | gone here; notice `removal_unconfirmed` with the label |
| not connected, and session not `full` | no removal record; gone; the same notice |
| bridge missing | gone; the same notice |
| between two automatic attempts | no later connect and no search |
| while a connect is in flight | the link that opens is closed; the phone is not in the store or the list |
| while its search is open | search closed, scan stopped; a search for another phone stays |
| twice | the second action does nothing while the first runs; `removing` is true meanwhile |
| the other phone | stays connected with its codes |
| store fails | fail-closed state, `trustStatus` `re-pair-required` |
| reset while healthy | nothing happens |
| reset while unreadable | every phone and code gone, pairing closed, `trustStatus` `ok`, `error` null, and a new pairing works without a reload |
| reset fails | notice `reset_failed`, `trustStatus` stays `re-pair-required` |

- [ ] **Step 2: Run** `npx vitest run test/connector/remove-phone.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in the order of design D6: end the cycle, hold back, forget the failure, close the search; then `removePeer`, then always `revokePeer`; then refresh the directory. A kept id set `removedPeers` makes late outcomes do nothing; pairing the phone again takes the id out. A successful reset also clears the page-wide `authentication_failed` that the unreadable store caused; `resetTrust` alone leaves it.
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): remove phones and reset unreadable pairing data`

### Task 12 (tasks.md 3.1): View model

**Files:** Modify `src/connector/view-model.ts`, `src/connector/phones.ts`; create `src/connector/code-cards.ts`, `src/connector/page-text.ts` (failure and guidance texts, moved out of `view-model.ts`); tests `test/connector/phones.test.ts`, `test/connector/code-cards.test.ts`, `test/connector/page-text.test.ts`, `test/connector/view-model.test.ts`.

**Interfaces — Produces** (`ConnectorViewModel` gets `codeCards`, `phones`, `search`, `pairing`, `reset`, `notice`, `codesLoaded`; `recentCodes` goes away in Task 13):

```ts
export type PhoneState = 'connected' | 'connecting' | 'reconnecting' | 'searching' | 'not_connected' | 'unfinished' | 'limited';
export interface RowAction { visible: boolean; enabled: boolean; label: string }   // label is the accessible name
export interface PhoneRow {
    peerId: string; name: string; fingerprint: string; showFingerprint: boolean;
    state: PhoneState; stateText: string; pullText: string | null; note: string | null;
    connectionHandle: string | null;
    connect: RowAction; disconnect: RowAction; refresh: RowAction; remove: RowAction;
}
export interface CodeCard {
    key: string; phone: string; fingerprint: string | null; code: string; merchant: string | null; amount: string;
    age: string; left: string; copyLabel: string; copyResult: string | null;
}
export interface SearchPanel { open: boolean; byUser: boolean; title: string; text: string; devices: FoundDevice[] }
export interface FoundDevice { handle: string; label: string; canConnect: boolean }   // no address: `hintLabel` of DeviceRow is not shown any more
```

- [ ] **Step 1: Write the failing table tests** with this copy:

| Case | Text |
|---|---|
| states | `Connected`, `Connecting…`, `Reconnecting…`, `Searching…`, `Not connected`, `Setup is not finished`, `Connected without codes. Disconnect and connect again to get codes.` |
| action names | `Connect Pixel 8`, `Disconnect Pixel 8`, `Refresh codes from Pixel 8`, `Remove Pixel 8`; with a second phone of that name `… Pixel 8, 3D9F 07B2 C41A` |
| `chooseConnect` | `Choose Connect to search for this phone.` |
| address failure | `Pixel 8 did not answer. Check that it is near, that Bluetooth is on and that sharing is on in Veles.` |
| authentication failure | `Pixel 8 could not be verified. Remove it here and pair it again if this happens again.` |
| authentication failure with `chosen` | `This was not Pixel 8, or it no longer trusts this computer. Choose another device, or remove Pixel 8 here and pair it again.` |
| unfinished phone refused | `Pixel 8 does not know this computer. Remove it here and pair it again.` |
| pull failure | `Pixel 8 gave no usable answer. Connect to it again.` |
| other phone failure | `Could not connect to Pixel 8. Try again.` |
| Windows, `inARow` 3 or more | the row adds `If this keeps happening, remove Pixel 8 from the Bluetooth devices in Windows settings.` |
| pull states | today's texts of `pullText` |
| age by remaining 600, 541, 540, 420, 1 s | `just now`, `just now`, `1 min ago`, `3 min ago`, `9 min ago` |
| left by remaining 600, 61, 60, 59 s | `10 min left`, `1 min left`, `1 min left`, `less than a minute left` |
| copy | name `Copy code from Pixel 8`; with two codes of that phone it adds the age; results `Copied` and `Could not copy. Select the code and copy it yourself.` |
| notices | `This code has expired.`; `Pixel 8 is removed here. It may still list this computer: remove this computer on the phone too.`; `The pairing data could not be reset. Reload this page and try again.` |
| search for a phone | title `Find Pixel 8`; running and empty: `No phone found yet. Open Veles on the phone, turn sharing on and keep the phone near.`; with devices: `Choose Pixel 8 from the list.` |
| pairing | title `Pair a phone`; `choose` empty as above; `code`: `Type the six digits that the phone shows.`; invalid: `Enter exactly six digits.`; `running`: `Pairing…`; `paired`: `Pixel 8 is paired. Check that the phone shows the same fingerprint: 3D9F 07B2 C41A`; `failed`: `Pairing did not work. Check that the phone shows a code, remove the phone from the list if it is already there, and try again.` |
| reset | only while `re-pair-required`: `The pairing data of this computer cannot be read.` with the button `Reset pairing data` |
| bridge missing | on Windows and macOS: `Install the Veles Native Bridge package for Windows, then choose Retry. Your phones stay paired.` (or `for macOS`), link shown; elsewhere: `The Veles Native Bridge is available for Windows and macOS only.`, no link |
| bridge outdated | `Update the Veles Native Bridge or this extension, then choose Retry. Your phones stay paired.`, link shown; never the words of the missing case |
| bridge ended | `The Veles Native Bridge stopped. Choose Reconnect to start it again.` |
| Bluetooth by stage | `radio_off`, `radio_disabled`, `radio_unknown`: `Turn Bluetooth on, then try again.`; `no_adapter`, `adapter_unavailable`: `This computer has no Bluetooth adapter that Chrome can use.`; `le_unsupported`, `unsupported`: `The Bluetooth adapter of this computer does not support Bluetooth Low Energy.`; `access_denied`, `access_denied_user`, `access_denied_system`, `consent_required`, `disabled_by_user`, `disabled_by_policy`, `permission_pending`: `Allow Bluetooth access for the Veles Native Bridge in the system settings, then choose Retry.` (macOS keeps today's text) |
| unknown stage | `The bridge reported a problem. Choose Retry to start it again.` |

Further tests: every row state against the four actions as the spec requirement "Actions of a phone row" says, the bridge missing included; two phones with one name show both fingerprints on rows and cards; one phone shows none; empty merchant is null; an event without currency has no trailing space; cards keep the order of `live()`; `userFailure` fills the banner with the phone's name; a JSON scan of the model of a page with two phones, a connection, a found device with an address and a failure finds no installation id, address or handle outside `peerId`, `connectionHandle`, `handle`, `key`, `connections`, the old `devices` and `diagnostics`, and the code only in `codeCards[].code`.
- [ ] **Step 2: Run** the four files. Expected: FAIL.
- [ ] **Step 3: Implement.** `guidanceFor` and `errorMessage` move to `page-text.ts` as tables by code and stage; `buildViewModel` calls new builders and must not get above its listed score. The user's system comes from the context field `system: 'windows' | 'macos' | 'other'`, which the bootstrap fills from `navigator.userAgentData?.platform ?? navigator.platform`; the bridge's own platform wins when it is known. Adapt the existing assertions on old guidance texts.
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): describe phones, codes and errors for the page`

### Task 13 (tasks.md 3.2): Page structure and styles

**Files:**
- Create: `src/connector/page-view.ts` (receives `DocumentConnectorView`, `requireElement` and `actionButton`; `connector.ts` re-exports the view), `src/connector/keyed-list.ts`, `test/connector/fake-dom.ts`
- Modify: `connector.html`, `src/connector.ts`, `src/connector/view-model.ts` (delete `recentCodes`), `test/delivery/connector-pull.test.ts` (its fake elements move to `fake-dom.ts`)
- Test: `test/connector/page-view.test.ts`, `test/connector/keyed-list.test.ts`, `test/connector/page-style.test.ts`

**Interfaces — Produces:**

```ts
/** Keeps the node of a key that stays, inserts and removes only what changed, and never moves a node when the order is the same. */
export function updateKeyedList<T>(list: HTMLElement, items: readonly T[], spec: {
    key(item: T): string; create(item: T): HTMLElement; update(node: HTMLElement, item: T): void;
}): void;
export function setText(node: Node, text: string): void;    // writes only when it differs
```

Page order and ids: `header` (`#status`, `#host-status`, `#host-guidance` with `#bridge-link`), `#error-banner`, `#page-notice`, `#reset-panel` (`#reset-button`), `#codes-section` (`#codes-heading`, `#code-list`, `#codes-empty`), `#phones-section` (`#phones-heading`, `#phone-list`, `#phones-empty`, `#pair-button`), `#search-panel` (`#search-heading`, `#scan-status`, `#device-list`, `#search-button` "Search again", `#stop-scan-button`, `#close-search-button`), `#pairing-panel` (`#pairing-heading`, `#pairing-text`, `#pairing-form` with `#pairing-input` and `#pairing-submit`, `#pairing-retry`, `#pairing-close`), `#remove-dialog`, `#reset-dialog`, bridge controls (`#reconnect-button`, `#reconnect-status`, `#shutdown-button`), `#announcer`, `#diagnostics` with its synthetic copy test. The device list is one element, used by search and by the pairing step `choose`. `#connection-list` goes away; `connections` stays in the view model.

- [ ] **Step 1: Write the failing tests.** `keyed-list.test.ts`: the node of a kept key is the same object after an update, an insertion before it and a removal; unchanged text is not written (count the setter calls); a changed order puts nodes right. `page-view.test.ts`: cards, rows and panels from a view model; hidden panels; a merchant `<b>x</b>` arrives as `textContent` and no `innerHTML` is used; each button sends its action (`copy_code`, `connect_phone`, `disconnect`, `refresh_codes`, `open_pairing`, `close_pairing`, `search`, `stop_scan`, `close_search`, `connect`, `retry`, `shutdown`); `#bridge-link` has the release address of design D8, `target="_blank"` and `rel="noopener noreferrer"`; no list has `aria-live`; a found device with an address shows its label only. `page-style.test.ts` reads `connector.html`: every pair of text and background variables used together reaches 4.5 to 1 in both schemes, and the focus outline 3 to 1 against both backgrounds; `button`, `input` and `summary` have `min-height: 2.75rem` and buttons `min-width: 2.75rem`; there is a `forced-colors: active` block.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement.** One column with `overflow-wrap: anywhere` on names and merchants; the code uses a monospace font of 1.5 rem and stays selectable. In forced colours cards, panels and buttons get a `1px solid` system colour border and the focus `outline: 3px solid Highlight`. `renderSecondaryPage` keeps working: it disables the buttons that exist and hides the sections for codes and phones.
- [ ] **Step 4: Run `npm test`, then `npm run build`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): rebuild the connector page around codes and phones`

### Task 14 (tasks.md 3.3): Interaction and accessibility

**Files:** Create `src/connector/announcer.ts`; modify `src/connector/page-view.ts`, `connector.html`; tests `test/connector/announcer.test.ts`, `test/connector/page-interaction.test.ts`.

**Interfaces — Produces:**

```ts
/** Text for the one status line, or null when nothing is new. The first model with `codesLoaded` is the baseline and announces no code. */
export class Announcer { next(view: ConnectorViewModel): string | null }
// ConnectorView gets: onPairingCode?(listener: (code: string) => void): () => void
```

- [ ] **Step 1: Write the failing tests.** Announcer: `1 new code from Pixel 8`, `2 new codes from Pixel 8`, two phones joined with `. `; an event that is pulled again, expires or changes its age announces nothing; `Searching for Pixel 8` once when a search opened by itself, nothing when the user opened it; the code is in no text; two equal announcements in a row differ by a trailing no-break space. Interaction, with the fake DOM's focus:

| Test | Assertion |
|---|---|
| focus on Copy, another phone delivers | the same button keeps the focus |
| the focused card expires | focus on `#codes-heading` (`tabindex="-1"`); a focused phone row that goes: `#phones-heading` |
| the focused button gets disabled or hidden | focus moves to the next enabled button of the same row, else to the section heading |
| the user opens search or pairing | focus on the panel heading; closing returns it to the button that opened it, or to `#phones-heading` when that is gone |
| a search opens by itself | the focus does not move |
| step `code` | focus on `#pairing-input`; it has a label, `inputmode="numeric"`, `autocomplete="off"`, `maxlength="6"`; an invalid entry sets `aria-invalid` and `aria-describedby` |
| submit | the listener gets the digits once and the input is empty; empty too after cancel, `paired`, `failed` and `dispose` |
| Remove | opens `#remove-dialog` with the phone's name; Cancel, Escape and closing send nothing; confirming sends `remove_phone` once |
| the phone goes while its dialog is open | the dialog closes and nothing is sent |
| Reset | the dialog says that every phone must be paired again and must remove this computer; the same cases |

- [ ] **Step 2: Run** the two files. Expected: FAIL.
- [ ] **Step 3: Implement.** The dialogs are native `<dialog>` elements opened with `showModal()`. Keep the focus rules in functions of their own; `restoreListFocus` is deleted and leaves the complexity baseline.
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): make the connector page usable by keyboard and screen reader`

### Task 15 (tasks.md 3.4): Production bootstrap

**Files:** Modify `src/connector.ts`, `src/debug/probe.ts` only if a type changed; tests `test/bundle.test.ts`, `test/delivery/connector-pull.test.ts`.

- [ ] **Step 1: Write the failing test** in the guard section of `bundle.test.ts`: the text files of the production bundle contain `Pair a phone`; the existing `FORBIDDEN` checks stay unchanged.
- [ ] **Step 2: Wire** `copyText: (text) => navigator.clipboard.writeText(text)`, the system name, `view.onPairingCode` to `app.submitPairingCode`, and the dialogs. Check the order of the end-of-page handler: `ended = true`, `app.stopCodes()`, `port.disconnect()`, then as today. Split the synthetic copy test out of `bootstrapOwnedConnector`, so that its score does not rise.
- [ ] **Step 3: Run** `npm test`, `npm run build`, `npm run test:bundle` and `npm run package`. Expected: PASS; the development panel is in no production file.
- [ ] **Step 4: Commit** `feat(web-extension): offer the new connector page in every build`

### Task 16 (tasks.md 4.1): Browser proof of codes, badge and layout

**Files:** Create `scripts/test-history-browser.mjs`; modify `package.json`: `"test:browser": "node scripts/test-browser.mjs && node scripts/test-history-browser.mjs"`.

- [ ] **Step 1: Write the script** after the pattern of `scripts/test-browser.mjs`: a copy of `dist/` in a temporary folder, its content script pointed at a local HTTP page, headless Chromium, no registered host, clean-up in `finally`. Seed one active phone through `trust.js` as `seedTrust` does, and stored codes through the worker's `chrome.storage.session`. Waiting for real Chrome timers is allowed here, because this is no unit test; poll with a limit.

| Check | Expected |
|---|---|
| open the page with two stored codes, no host | both cards show; on Linux the guidance is `The Veles Native Bridge is available for Windows and macOS only.` without a link |
| badge, read with `chrome.action.getBadgeText({})` in the worker | `2`; the title holds no code |
| Copy with granted clipboard permission | `navigator.clipboard.readText()` equals the code, leading zero included; the card says `Copied` |
| reload | both cards again |
| one code with 5 s left, page closed | the badge is empty at once; the store no longer holds that code at most 40 s later (35 s and 5 s for the test itself) |
| an unrelated tab opens and closes | the badge does not change |
| `chrome.storage.local` and `sync` | no code and no merchant |
| content script | `chrome.storage.session.get` is refused |
| 320 px wide, two phones, five codes | `scrollWidth <= clientWidth` for the document; every visible button, input, summary and link that is a control is at least 44 by 44 |
| `page.emulateMedia({ forcedColors: 'active' })` | buttons and cards have a visible border, and a focused button an outline |
| keyboard only | Tab reaches every enabled control in page order; Enter on Pair opens the panel; Escape closes the remove dialog |

- [ ] **Step 2: Run** `npm run build && npm run test:browser`. On this machine run it in the image `mcr.microsoft.com/playwright:v1.58.2-noble`, with `VELES_TEST_CHROMIUM` when needed. Expected: both scripts pass.
- [ ] **Step 3: Prove that it can fail:** change the copied text, then remove the alarm, each time run it, see the matching check fail, and undo the change.
- [ ] **Step 4: Commit** `test(web-extension): prove codes, badge and layout in Chromium`

### Task 17 (tasks.md 4.2): Connector browser script

**Files:** Modify `scripts/test-connector-browser.mjs`.

- [ ] **Step 1: Run the script on the base commit** `12debbf` in a temporary worktree and note the last check that passes.
- [ ] **Step 2: Bring it to the new page:** open the search through the row's Connect, choose from `#device-list`, read rows from `#phone-list` by name, replace checks of per-connection rows by the phone rows and diagnostics, and replace the check of the `ON` badge by the count. Remove no scenario; a phone that was only a fake link in the old script needs its own seeded trust record.
- [ ] **Step 3: Run** `npm run build && npm run test:connector-browser`. Expected: it gets at least as far as in Step 1; when both stop at the same place, name it in the pull request. Remove the temporary worktree.
- [ ] **Step 4: Commit** `test(web-extension): follow the new connector page in the browser script`

### Task 18 (tasks.md 5.1): Documentation

**Files:** Modify `docs/rfcs/2026-08-21-otp-external-devices.md`, `docs/otp-07-connector.md`, `docs/otp-08-background-clipboard.md`, `docs/otp-12-gate-b-runbook.md`; `docs/user/install.mdx` only when `grep -n -i extension` shows a statement that is no longer true.

- [ ] **Step 1: Add to the RFC's status section**, after the last entry of 2026-12-24:

> Amended on 2026-12-24 (owner decision, given in the OTP-17 task thread; not a GitHub approval): the production
> build of the extension may pair phones while Gate B is open. It must not be published or given to users before
> Gate B is accepted. This replaces the sentence "The production extension still has no pairing" in the entry of
> OTP-14.
>
> Amended on 2026-12-24 with OTP-17 (approved with its task file): received codes stay in Chrome's browser-session
> storage until they expire, also when the connector page is reloaded, closed, frozen or discarded. Only the end of
> a native port that had become ready clears them, not a missing bridge. The toolbar badge is global: it shows the
> number of live codes while the connector page is alive, and replaces the per-tab diagnostic badge.

- [ ] **Step 2: Correct** in `otp-07-connector.md` the permission list and the bullets about addresses, reconnect and page layout; in `otp-08-background-clipboard.md` the `ON` badge, the permission list and what outlives the page; in the runbook the steps for forced freeze, forced discard and connector closure: first have at least one live code, then look at the global badge. Leave recorded results of past runs as they are.
- [ ] **Step 3: Run** from the root the commands of `docs/agent-guidance.md` and `docs/documentation-site.md`, and `node --test protocol/checks/gate-b-journeys.test.mjs protocol/checks/gate-b-matrix-journeys.test.mjs`. Expected: no finding, all pass.
- [ ] **Step 4: Commit** `docs(docs): describe the connector page, its codes and its badge`

### Task 19 (tasks.md 6.1): Checks

- [ ] **Step 1: Run** in `web-extension/`: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:bundle`, `npm run test:browser`, `npm run package`; from the root: the docs checks of Task 18 and `node .agents/harness/verify-gate/cli.mjs run turn-end`. Independent commands may run side by side; `build`, `test:bundle` and `package` write the same folders and may not. Expected: all pass. Fix what fails, and never weaken a check.

### Task 20 (tasks.md 6.2): Chrome on Windows with two phones

Load the `homepc` skill first. Use the two phones that `adb devices` lists; one of them has a lock screen. Use `adb` for install, posting, logs and Bluetooth, and the bound device tools for the phone's screens.

- [ ] **Step 1: Phones.** Build, sign, compare certificates, install and prepare the fixture package exactly as Task 12, Step 1, of `openspec/changes/archive/2026-12-24-otp-14-protected-pull/plan.md` says. On a signer mismatch stop and ask. Never clear app data.
- [ ] **Step 2: Chrome.** Build with a production identity as well as for development, and load the development build in a dedicated profile with the registered native host, as `docs/otp-12-gate-b-runbook.md` "Common commands" and `docs/otp-10-physical-runs.md` describe. Never write a pairing code, OTP, key or installation id into a record.
- [ ] **Step 3: Run the scenarios.**

| Scenario | Expected |
|---|---|
| Pair phone A from the page: search, choose, type the digits | same fingerprint on both sides; A connects and is pulled without another click |
| Pair phone B with a wrong code, then with the right one | `Pairing did not work …`, nothing added; then as above |
| One OTP on each phone, Refresh | two cards, each with its phone; the badge shows 2 on every tab |
| Copy each | the Windows clipboard holds that code; `Copied` |
| Reload; close and reopen the page | the cards show at once; the badge is empty while closed; both phones reconnect by themselves |
| Close Chrome completely and start it again | no code before a phone answered |
| Lock phone A, Refresh | the text for a locked phone; B can still be refreshed |
| Turn Bluetooth of A off | only A's row changes; three attempts; then the search opens without moving the focus |
| Turn it on, choose A in the search | connected, and after a reload A connects without a search |
| Choose B's device while searching for A | not verified, the search stays open |
| Disconnect B, then restart the bridge | B stays disconnected until Connect |
| Turn Bluetooth of the PC off | the page asks to turn it on; no search opens |
| End the host process | codes cleared, the bridge restarts, both phones reconnect and deliver their live codes |
| Missing bridge: close the page, export and delete the host's registry key, open the page | install guidance with the link; phones and live codes stay |
| Import the key again, Retry without a reload | connected; the codes that were on the page are still there |
| Freeze, then discard the page (`chrome://discards`) with a live code | the badge is empty at once |
| Wait for an expiry with the page hidden | badge and card go within 35 s |
| Remove A while connected | A no longer lists the computer; its codes go |
| Remove B with its Bluetooth off | gone here, with the notice |
| The production build, loaded once | it offers `Pair a phone` and has no development panel |

- [ ] **Step 4: Scan.** For each code and merchant search `chrome.storage.local`, `sync`, the page's diagnostics, the extension's console logs and the phone's app data and log. Expected: no hit. `chrome.storage.session` holds live codes only.
- [ ] **Step 5: Restore** the registry key, Bluetooth, phone settings, listener access and test pairings, and stop sharing. Record commit, phones, Android, Windows and Chrome versions and each result for the pull request. A scenario that could not run is reported as not run.

### Task 21 (tasks.md 6.3): Chrome on macOS

- [ ] **Step 1: Run** `homepc --host mac status`. The Mac cannot be woken remotely. When it is away, ask the owner as `task-run`'s Park says; never report this run as done.
- [ ] **Step 2: Repeat** with the signed test host that `native-bridge/host/scripts/macos-test-bundle.sh` builds: pair, codes and copy, reload, Disconnect and Connect at once (the occupied link), search after a lost address, remove.
- [ ] **Step 3: Keyboard and VoiceOver:** reach and use every action by keyboard; VoiceOver reads the phone in every button name, announces a new code once without its digits, and reads the pairing error. Record the same facts, restore, and run `homepc session end` and `homepc --host mac session end`.

## After the archive step

The archive creates the main spec `chrome-connector-page`. On the same branch, before the pull request is ready:

- create `docs/dev/specs/chrome-connector-page.mdx`:

```mdx
---
title: "Chrome connector page"
description: "What the connector page shows and offers: phones, pairing, connecting, errors and access."
---

import Spec from "/openspec/specs/chrome-connector-page/spec.md";

<Spec />
```

- add `docs/dev/specs/chrome-connector-page` to the group "OTP delivery" in `docs.json`;
- fill the `Purpose` of the main spec from the capability line in `proposal.md`;
- `git add` the files, run `python3 docs/checks/check_site.py --root .` (expected: no finding for them), and commit `docs(docs): publish the connector page capability`.
