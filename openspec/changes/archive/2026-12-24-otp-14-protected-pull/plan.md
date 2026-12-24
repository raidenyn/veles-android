Planning: detailed

# OTP-14 Protected Pull Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax. The change's apply phase chooses the executor; `brainstorm.md` records it.

**Goal:** A paired computer gets the phone's recent OTP events over the protected session and shows them until they expire.

**Architecture:** On the phone, the delivery package implements a handler factory that the transport declares; the handler turns one `DeliveryDecision` into one record. In Chrome, a new folder `src/delivery/` holds the decoder, the two-clock history and the pull client. `ConnectorApp` composes the client into every session and owns clearing.

**Tech Stack:** Kotlin, coroutines, Hilt, JUnit 4, Robolectric; TypeScript, Vitest; Gradle for the loopback.

**Spec:** `proposal.md`, `design.md` (D1 to D10) and `specs/*/spec.md` in this folder; RFC section `### OTP-14`; `protocol/docs/veles-v1.md` OTP2-REC-030 to 035.

## Global Constraints

- The protocol and its fixtures are frozen: change nothing under `protocol/`.
- At most 5 events; remaining lifetime 0..600 seconds on the wire; answer limit 10 000 ms; wall-clock step tolerance 2 000 ms; purge at least every 30 000 ms.
- No code, merchant or amount in a log, diagnostic, exception text, file or browser storage.
- No new dependency, permission or manifest change. No use of `chrome.storage` for events.
- Tests never sleep and never read a real clock (`.agents/rules/repo-no-time-based-tests.md`).
- No sender for `push_event` or unsolicited policy notices, and no copy, badge or styling work.
- detekt: at most 8 constructor parameters, 140 columns. The web extension uses Prettier and ESLint.
- New Vitest files must be added to the `test` script in `web-extension/package.json`; it lists files one by one.
- Commits are `type(scope): description`. Gradle commands for the app run from `android/`, npm commands from `web-extension/` after `./gradlew rustWasm` at the root.

Path shorthands: `MAIN` = `android/app/src/main/java/me/nagaev/veles`, `TEST` = `android/app/src/test/java/me/nagaev/veles`, `DEBUG` = `android/app/src/debug/java/me/nagaev/veles`, `TESTDEBUG` = `android/app/src/testDebug/java/me/nagaev/veles`, `WEB` = `web-extension`.

## Review Focus

- The user revokes a phone while its answer is being processed: its codes do not come back (Tasks 5, 7).
- The laptop sleeps for an hour with codes on screen: they are gone at the first look (Tasks 5, 8).
- An old phone build answers every pull with `app_error`: one error, no endless reconnect (Tasks 6, 7).
- A Thai merchant name or an amount above 2^53: shown exactly (Tasks 4, 8).
- The phone locks between two pulls: the page says why nothing new arrives, and older codes stay (Tasks 6, 9).

## Dependencies and intermediate states

Tasks 1 and 2 add unused phone code. Task 3 switches the responder: from then on a debug phone answers with real events, and the old `velesDebug` hooks still decode them. Tasks 4 to 6 add unused Chrome code. Task 7 turns the automatic pull on and moves the debug hooks to it in the same commit, because the debug probe also handles `pull_events` and two owners of that record would both act on it. After Task 7 codes are stored but not shown; Task 8 shows them. Task 9 needs Tasks 2, 5 and 6. The verify gate runs after every ticked task, so every task ends with all tests passing.

---

### Task 1 (tasks.md 1.1): Phone encoder

**Files:**
- Create: `MAIN/delivery/OtpRecordCodec.kt`
- Test: `TEST/delivery/OtpRecordCodecTest.kt`

**Interfaces:**
- Consumes: `LiveOtpEvent`, `DeliveryPolicy`, `PhoneState`
- Produces: `internal object OtpRecordCodec` with `fun pullEvents(installationId: ByteArray, events: List<LiveOtpEvent>): ByteArray` and `fun blockedReport(policy: DeliveryPolicy, state: PhoneState): ByteArray`

- [ ] **Step 1: Write the failing tests.** Read `protocol/v1/fixtures/encoding.json` the way the existing Kotlin fixture tests do.

| Test | Assertion |
|---|---|
| `encodes the shared fixtures` | for `enc-body-otp-event-max-bounds`, `enc-body-otp-event-min` and `enc-body-otp-event-multibyte-code`: a `LiveOtpEvent` built from `expected.fields` encodes to `01` + `input.bytes` |
| `encodes five events` | the fields of `enc-body-pull-events-five` give its bytes |
| `empty list is one zero byte` | `[0]` |
| `more than five events is a programming error` | `IllegalArgumentException` whose message has no event content |
| `installation id must be 16 bytes` | `IllegalArgumentException` for 0 and 15 bytes |
| `blocked report` | `UNLOCKED_ONLY` with (true, false) gives `00 09`; with (false, false) `00 08`; `DISPLAY_ON` with (false, true) gives `01 0a` |
| `blocked report refuses an allowed state` | `IllegalArgumentException` for `ALWAYS` and for `DISPLAY_ON` with an interactive phone |

- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*OtpRecordCodecTest'`. Expected: compilation fails.
- [ ] **Step 3: Implement** with a big-endian `ByteBuffer` of the exact size. The event id is 32 hex characters → 16 bytes. The fixtures with lifetime 0 are valid input here; only the coordinator guarantees 1..600.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): encode OTP events for the protected session`

### Task 2 (tasks.md 1.2): Pull handler

**Files:**
- Create: `MAIN/session/DeliveryRecords.kt` (design D1), `MAIN/delivery/OtpPullHandler.kt`
- Modify: `MAIN/delivery/di/DeliveryModule.kt`, `TEST/sharing/TransportBoundaryTest.kt`
- Test: `TEST/delivery/OtpPullHandlerTest.kt`

**Interfaces:**
- Consumes: Task 1; `ApplicationHandler`, `RecordType`, `SessionContext`, `SessionReject`; `DesktopDeliveryCoordinator.recentEvents()`
- Produces: `DeliveryRecordHandlerFactory`, `DeliveryRecordsEntryPoint` exactly as in design D1
- Produces: `internal class OtpPullHandler(installationId: () -> ByteArray, recent: suspend () -> DeliveryDecision, log: (String) -> Unit) : ApplicationHandler`
- Produces: a `DeliveryModule` provider of `DeliveryRecordHandlerFactory` that uses `coordinator::recentEvents` and `VelesLog` with the tag `DesktopDelivery`

- [ ] **Step 1: Write the failing tests.** The test's `reply` stores a copy and keeps the original array.

| Test | Assertion |
|---|---|
| `eligible events` | one reply, type `PULL_EVENTS`, body equals `OtpRecordCodec.pullEvents(id, events)` |
| `eligible and empty` | one reply, body `[0]` |
| `blocked` | one reply, type `PHONE_POLICY_STATE`, body `00 09` for the default policy on a lit, locked phone |
| `disabled` | `SessionReject`, no reply |
| `decision is taken for every pull` | `recent` is called once per pull, and the second pull after a policy change gives the new answer |
| `request with a body` | `SessionReject`, `recent` not called |
| `body is erased after reply` | the original array is all zero after `handle` returns |
| `ack` | own id with a known and with a random event id: no reply, no exception; other installation id, 31 and 33 bytes: `SessionReject` |
| `unusable installation id` | an empty id: pull and ack both throw `SessionReject` |
| `id is read per session` | the supplier is called once for each `forSession`, not for each record |
| `handles only the two types` | true for `0x0200` and `0x0204`, false for every other `RecordType` |
| `log lines` | exactly `pull eligible count=2`, `pull blocked policy=unlocked_only`, `pull disabled`, `ack`; none contains the code, merchant or id used |

Boundary test: add to `allowedIntoTransport` one pair for each name the two delivery files import from `session`, with a comment that this is the reviewed protected-delivery connection. Add a test that `delivery/DesktopDeliveryCoordinator.kt` importing `session.ApplicationHandler` is still a violation. Leave `allowedFromTransport` unchanged.

- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*OtpPullHandlerTest' --tests '*TransportBoundaryTest'`. Expected: compilation fails.
- [ ] **Step 3: Implement** after design D2. The shared instance rejects records; `forSession` returns the working instance with the copied id.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): answer pull requests from the OTP buffer`

### Task 3 (tasks.md 1.3): One responder in every build

**Files:**
- Modify: `MAIN/sharing/SharingService.kt`, `DEBUG/session/BuildSessionExtensions.kt`, `android/app/src/release/java/me/nagaev/veles/session/BuildSessionExtensions.kt`, `DEBUG/debugprobe/GateBPullRouter.kt`, `DEBUG/debugprobe/ProbeReceiver.kt`
- Rename: `DEBUG/debugprobe/SyntheticProbeHandler.kt` → `SyntheticEventSource.kt`, and its test
- Modify tests: `TESTDEBUG/debugprobe/GateBPullRouterTest.kt`, `TESTDEBUG/session/GateBLoopbackMain.kt`, `TEST/sharing/SharingServiceTest.kt` and every other caller the compiler names
- Create: `TEST/sharing/GateBReleasePairingTest.kt`

**Interfaces:**
- Consumes: Task 2
- Produces, both build types: `fun applicationHandler(context: Context, delivery: ApplicationHandler): ApplicationHandler`
- Produces: `internal class GateBPullRouter(delivery: ApplicationHandler, fixture: GateBFixture, mode: () -> Boolean, log: (String) -> Unit)`
- Produces: `internal class SyntheticEventSource(localInstallationId, clock, random, log) : ProbeEventSource`, without `ApplicationHandler` and without `SyntheticEventLedger`; `validateAck` stays for the router
- Produces: `buildDebugHandler(identity, delivery, log, …): ApplicationHandler`, which returns `delivery` when `identity` is null

- [ ] **Step 1: Change the router tests first.** Replace the probe with a recording `delivery` handler. Keep these cases: one reply per session while armed; a mode flip between `handles` and `handle` answers once, now with `pull answered=buffer`; unarmed pulls reach `delivery` unchanged; a fixture-owned ack stays with the fixture, any other id goes to `delivery`; an ack that is not 32 bytes throws `SessionReject` before either; an ack with a foreign installation id reaches `delivery` and its `SessionReject` passes through; disarm returns pulls to `delivery`. Add: a `phone_policy_state` reply of `delivery` passes through the router; after the identity changes behind a running router, an ack with the new installation id reaches a real `OtpPullHandler` and is accepted; `buildDebugHandler(null, delivery)` is the same instance as `delivery`.
- [ ] **Step 2: Write `GateBReleasePairingTest`.** `release pairing stays closed until Gate B is accepted` reads `docs/gate-b/matrix.json` and the release `BuildSessionExtensions.kt`, finding both from the module or the repository root as `TransportBoundaryTest` does. If `gate_b_accepted` is not `true`, the source must contain `internal fun attachPairing(pairing: PairingEndpoint, onCancel: () -> Unit) = Unit`. Put the check in a function taking the two texts, and also test it with an open matrix and a changed release source: it reports a violation.
- [ ] **Step 3: Run** `./gradlew :app:testDebugUnitTest --tests '*GateB*' --tests '*Synthetic*' --tests '*SharingServiceTest'`. Expected: compilation fails.
- [ ] **Step 4: Implement** design D1 and D3. In `sessionHost()` create the delivery handler once with `identities::currentOrEmpty` and pass it to `applicationHandler`; the composite keeps three children. The Gate B loopback uses `OtpPullHandler` with an `Eligible` decision and no events.
- [ ] **Step 5: Run** `./gradlew :app:testDebugUnitTest :app:assembleRelease :app:releaseHookGuard detekt`, then `./gradlew sessionLoopbackCheck` from the root. Expected: all pass.
- [ ] **Step 6: Commit** `feat(android): serve recent OTP events to paired computers`

### Task 4 (tasks.md 2.1): Chrome decoder

**Files:**
- Create: `WEB/src/delivery/records.ts`
- Test: `WEB/test/delivery/records.test.ts`

**Interfaces:**
- Produces:

```ts
export interface OtpEventRecord {
    phoneInstallationId: string; eventId: string;
    receiptEpochSeconds: bigint; remainingLifetime: number;
    code: string; merchant: string;
    amountMagnitude: bigint; amountScale: number; currency: string;
}
export interface PolicyState {
    policy: 0 | 1 | 2; interactive: boolean; unlocked: boolean;
    eligible: boolean; responseToPull: boolean;
}
export function decodeOtpEvent(body: Uint8Array, phoneId: string): OtpEventRecord; // one push_event body
export function decodePullEvents(body: Uint8Array, phoneId: string): OtpEventRecord[];
export function decodePolicyState(body: Uint8Array): PolicyState;
export function encodeEventAck(phoneId: string, eventId: string): Uint8Array;
```

- [ ] **Step 1: Write the failing tests.**
  - Every case of `protocol/v1/fixtures/encoding.json` with the layout `otp_event`, `push_event`, `pull_events` or `phone_policy_state`: accepted with the expected fields, or throws `SessionReject`. Pass the installation id in the body as the expected phone id: bytes 0 to 15 of an event body, bytes 1 to 16 of a non-empty `pull_events` body, and any 16 bytes for an empty one. The test also asserts that it ran exactly 22 cases, so a renamed layout cannot empty it.
  - `enc-body-event-ack-ok` equals `encodeEventAck` of its fields.
  - Not in the fixtures, all `SessionReject`: another phone id; a repeated event id in one record; a count of 2 with one event; one trailing byte; a UTF-8 byte order mark is kept as text, not stripped (accepted, code unchanged).
  - Policy: `00 07` accepted and eligible; `01 01` rejected, because a lit phone is eligible under `Display on`; `02 08` rejected, because `Always` is always eligible.
  - An error's message contains no byte of the record.
- [ ] **Step 2: Run** `npx vitest run test/delivery/records.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** by moving `Cursor`, `decodeText`, `decodeCurrency` and `decodeEvent` from `src/debug/probe.ts`, and throwing `SessionReject`. Leave the probe's own copy until Task 7. Add the test file to `package.json`.
- [ ] **Step 4: Run the Step 2 command and** `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): decode OTP event records`

### Task 5 (tasks.md 2.2): Chrome history

**Files:**
- Create: `WEB/src/delivery/history.ts`
- Test: `WEB/test/delivery/history.test.ts`

**Interfaces:**
- Consumes: `OtpEventRecord`
- Produces:

```ts
export interface HistoryDeps {
    monotonic(): number; wall(): number;               // milliseconds
    setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void;
    onChange(): void;
}
export interface PullAnchor { readonly phoneId: string; /* clocks and generations, opaque */ }
export class OtpHistory {
    constructor(deps: HistoryDeps);
    begin(phoneId: string): PullAnchor;
    merge(anchor: PullAnchor, events: readonly OtpEventRecord[]): boolean; // false: anchor is stale, nothing changed
    entries(): readonly OtpEventRecord[];   // purged first; latest expiry first, ties by key
    purge(): void;
    removePhone(phoneId: string): void;
    clear(): void;
    dispose(): void;                         // clear without onChange, cancel the timer
}
```

- [ ] **Step 1: Write the failing tests** with a hand-advanced monotonic clock, a separate wall clock and a manual timer queue.

| Test | Assertion |
|---|---|
| `merges by phone and event id` | the same event twice → one entry; the same event id from two phones → two |
| `counts from the request` | anchor at 0, merge at 4 000 ms, lifetime 60: present at 59 999, gone at 60 000 |
| `repeat never extends` | lifetime 100 at 0, the same event with 600 at 10 000: gone at 100 000 |
| `repeat can shorten` | lifetime 600 at 0, the same event with 50 at 10 000: gone at 60 000 |
| `lifetime zero is not stored` | `merge` returns true, no entry |
| `limit across phones` | four of phone A with lifetimes 100, 200, 300, 400 and three of B with 500, 550, 600: left are A 300, A 400 and the three of B |
| `sleep` | monotonic stands still, wall advances 601 000 ms: no entry |
| `wall set back 1 s` | entry stays, and expires by the monotonic clock |
| `wall set back 2 001 ms` | no entry; a new `begin` and `merge` stores again |
| `wall set back during a pull` | anchor at wall 10 000 000, merge at wall 6 400 000 with lifetime 60; monotonic then stands still: present at wall 6 459 999, gone at 6 460 000 |
| `small steps back do not add up` | three steps back of 1 000 ms: emptied at the third |
| `removePhone` | only that phone's entries go; an anchor taken before returns false and stores nothing; another phone's earlier anchor still works |
| `clear` | everything goes; every earlier anchor returns false |
| `timer purges` | with lifetime 40: timers are armed for 30 000 then 10 000 ms; after them `onChange` ran and there is no entry; no timer remains |
| `dispose` | no timer, no entry, no `onChange` |

- [ ] **Step 2: Run** `npx vitest run test/delivery/history.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** design D5. `purge` calls `onChange` only when it removed something. After a wall step back, reset the highest value to the current one and do not raise a generation.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS. Add the file to `package.json`.
- [ ] **Step 5: Commit** `feat(web-extension): keep recent OTP events in page memory`

### Task 6 (tasks.md 2.3): Pull client

**Files:**
- Create: `WEB/src/delivery/pull.ts`
- Test: `WEB/test/delivery/pull.test.ts`

**Interfaces:**
- Consumes: Tasks 4 and 5; `ApplicationHandler`, `SessionContext` from `src/session/engine.ts`; `RecordType`, `SessionClass`
- Produces:

```ts
export const PULL_RESPONSE_TIMEOUT_MS = 10_000;
export type PullState =
    | { kind: 'pulling' } | { kind: 'received'; count: number } | { kind: 'empty' }
    | { kind: 'blocked'; policy: 0 | 1 };
export type PullOutcome =
    | { kind: 'events'; events: readonly OtpEventRecord[] } | { kind: 'blocked'; policy: 0 | 1 };
export interface PullClientDeps {
    history: OtpHistory;
    send(handle: string, type: number, body: Uint8Array): Promise<void>;
    close(handle: string): void;
    onChange(): void;
    onFailed(handle: string): void;
    setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void;
}
export class PullClient {
    constructor(deps: PullClientDeps);
    handlerFor(handle: string, phoneId: string): ApplicationHandler;
    pull(handle: string): Promise<PullOutcome>;       // rejects when the pull fails or is interrupted
    state(handle: string): PullState | undefined;
    settled(handle: string): Promise<void>;           // resolves when no pull is outstanding; never rejects
    sessionClosed(handle: string, reason: string): void;
    dispose(): void;
}
```

- [ ] **Step 1: Write the failing tests.** Use the handler directly with a recording `reply`.

| Test | Assertion |
|---|---|
| `full session pulls once at open` | `unprompted()` of the `forSession` instance returns one empty `PULL_REQUEST`; state `pulling`; a timer of 10 000 ms |
| `other classes do not pull` | `ACTIVATION_RECOVERY` and `FULL_PENDING_PEER`: no record, no state, no timer |
| `answer is merged then acknowledged` | when the first ack is sent the history already holds both events; two acks with the right ids; state `received` 2; timer cancelled |
| `known and expired events are acknowledged` | one known event and one with lifetime 0: two acks |
| `only expired events` | state `empty` |
| `refresh joins the outstanding pull` | two `pull()` calls while one is unanswered: same promise, no `send` |
| `refresh after an answer` | one `send` of an empty `PULL_REQUEST` |
| `pull without a full session` | rejects, no `send` |
| `refresh whose send fails` | the promise rejects, no state `pulling` remains, no timer |
| `design D6 table` | one case per row; the rows that end the session throw `SessionReject`, leave the history unchanged and send no ack |
| `blocked keeps older events` | state `blocked` with the policy; an entry merged before is still there |
| `no answer` | after 10 000 ms: `onFailed` once, then `close` once; the promise rejects |
| `interruption` | `sessionClosed` with each neutral reason of design D6 during a pull: promise rejects, no `onFailed` |
| `refusal` | `sessionClosed(handle, 'app_error')` and `'dependency'` during a pull: `onFailed` once |
| `failure is reported once` | a malformed answer, then `sessionClosed(handle, 'authorization')`: `onFailed` once |
| `closed without a pull` | `app_error` with nothing outstanding: no `onFailed` |
| `cleared during the answer` | `history.removePhone` between request and answer: nothing stored, no ack, the promise rejects with the fixed text for a cleared pull, no `onFailed`, the state is removed |
| `settled` | resolves at once without a pull; else after the answer, the timeout or the interruption |
| `two sessions` | a malformed answer on one handle leaves the other's outstanding pull and state unchanged |
| `rejections carry no content` | every rejection message is one of a fixed list without OTP data, and an unused promise causes no unhandled rejection |

- [ ] **Step 2: Run** `npx vitest run test/delivery/pull.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** design D6. Take the anchor with `history.begin` before the request leaves. Settle before the first acknowledgement, so a refresh from a listener is a new pull.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS. Add the file to `package.json`.
- [ ] **Step 5: Commit** `feat(web-extension): add the protected pull client`

### Task 7 (tasks.md 2.4): Connector wiring and debug hooks

**Files:**
- Modify: `WEB/src/connector.ts`, `WEB/src/connector/sessions.ts`, `WEB/src/connector/errors.ts`, `WEB/src/connector/revocation.ts` (comments only), `WEB/src/debug/probe.ts`
- Modify tests: `WEB/test/connector/session-harness.ts`, `WEB/test/connector/sessions.test.ts` (the row `every end is reported`), `WEB/test/connector/connector-app.test.ts` and the app-level tests that open a full session, `WEB/test/debug-probe.test.ts`, `WEB/test/bundle.test.ts`
- Test: `WEB/test/delivery/connector-pull.test.ts`

**Interfaces:**
- Consumes: Tasks 4, 5 and 6
- Produces: a new last constructor parameter of `SessionManager`, `onSessionEnded?: (handle: string, reason: string) => void`, called once by `terminate` for every session, whether or not the engine still has its session id. `onSessionClosed` is unchanged.
- Produces: `SessionManager.removalPending(handle: string): boolean`, true from `requestRemoval` until it settles
- Produces: failure code `pull_failed` and `synthesizePullFailed(): ConnectorFailure` (`recoverability: 'retryable'`, `stage: 'pull'`)
- Produces on `ConnectorApp`: `pullRecent(handle: string): Promise<PullOutcome>`, `purgeHistory(): void`; optional `ConnectorAppDeps.monotonic` and `wall`, by default `performance.now()` and `Date.now()`
- Produces: `velesDebug.pull(handle?)` and `pullAll(handle?)` with their present return types
- Produces in the harness: `answerPull(fixture, phoneSide, answer?)`, which acknowledges the posted request, checks that it is a `pull_request` and emits the answer (default: count 0)

- [ ] **Step 1: Write the failing tests** with two phones where the row needs them.

| Test | Assertion |
|---|---|
| `connect pulls` | after manual connect one `pull_request` is posted; two events are stored and two acks posted |
| `reconnect pulls again` | link lost before the answer: recovery opens a new session, which pulls and stores the events once |
| `lost acknowledgements` | link lost after the answer: the reconnect pull returns the same events; no duplicate, expiry not later |
| `malformed answer is isolated` | phone B sends a bad answer: B's session closes and its link is disconnected, failure `pull_failed`, no reconnect scheduled; phone A refreshes successfully |
| `refused pull does not loop` | `app_error` as the answer: one failure, no reconnect scheduled |
| `no answer does not loop` | advance 10 000 ms: the same |
| `every end is reported` | in the `SessionManager` tests: `onSessionEnded` runs once with the handle and reason for an engine end (`app_error`, `authorization`, `idle`), for `close(handle)` and for a lost link |
| `removal waits for the pull` | `removePeer` during the opening pull: `removal_request` is posted only after the answer, and the result is `removed` |
| `refresh during removal` | `pullRecent` rejects, nothing is posted, and the removal still completes |
| `revoke and mutual removal` | only that phone's events go |
| `revoke during the answer` | hold the answer's step open, revoke, release: no event of that phone |
| `clear all` | one case each for reset, store failure, host exit, user close with Retry, and `dispose` |
| `disconnect keeps events` | after a user disconnect the entry stays, and expires on time |
| `diagnostics` | after a pull the diagnostic ring, as JSON, has no code or merchant |

- [ ] **Step 2: Run** `npx vitest run test/delivery/connector-pull.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** design D6 and D7. Compose with `composeHandlers(engine.handler, removal, pulls.handlerFor(handle, peerId))`. Pass `historyCleanup: (id) => history.removePhone(id)`. Clear in `failClosed`, at the start of `resetTrust`, in `handleClose` before its first early return, and in `dispose`. Pass `pulls.sessionClosed` as `onSessionEnded`. `removePeer` awaits `pulls.settled(handle)` of that phone's session before `removeMutually`; `pullRecent` rejects while `removalPending(handle)`. In `onFailed`, add the handle to `sessionFailedHandles` before `applyFailure`. Correct the comments that say OTP-13 registers the history cleanup.
- [ ] **Step 4: Update the existing app tests** with `answerPull`. Do not weaken an assertion and do not add a switch that turns the pull off.
- [ ] **Step 5: Change the probe tests.** Keep the session-selection, u64, expired-event, count, duplicate and bounds cases; they now run through the production pull. Change the one-event rule: a count other than one rejects the call and the session stays open. Add: a blocked answer rejects both hooks with `unlocked_only` or `display_on` in the message; a real event is returned with `code` and `merchant` `[redacted]`, `amountMagnitude` `0n`, and is not in the readout; a synthetic one is returned in full and shown.
- [ ] **Step 6: Implement** design D9. The probe handler keeps only `push_event` and decodes it with `decodeOtpEvent`. Remove the probe's decoder, its `pending` map and the pull types. Keep the string `veles-debug-pullAll` in the module, because the bundle test looks for it.
- [ ] **Step 7: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` and `npm run test:bundle`. Expected: PASS after the chunk list in `bundle.test.ts` names a new shared chunk, if the build emits one. The only other change to that test is `[redacted]` in its forbidden strings.
- [ ] **Step 8: Commit** `feat(web-extension): pull recent OTP events after every connection`

### Task 8 (tasks.md 2.5): Page

**Files:**
- Modify: `WEB/src/connector/view-model.ts`, `WEB/src/connector.ts`, `WEB/connector.html`
- Test: `WEB/test/connector/view-model.test.ts`, `WEB/test/delivery/connector-pull.test.ts`

**Interfaces:**
- Consumes: Task 7
- Produces: `ConnectionRow.pullText: string | null`, `ConnectionRow.canRefresh: boolean`, `ConnectorViewModel.recentCodes: { key: string; text: string }[]`, action `{ type: 'refresh_codes'; connectionHandle: string }`, `export function formatAmount(magnitude: bigint, scale: number): string`

- [ ] **Step 1: Write the failing tests.**
  - Each text of design D8, exactly, including `Received 1 recent code.`
  - `canRefresh` is true only for a connected full session with no pull running and no removal pending.
  - `formatAmount`: `(10050n, 2)` → `100.50`; `(5n, 2)` → `0.05`; `(7n, 0)` → `7`; `(18446744073709551615n, 8)` → `184467440737.09551615`.
  - Row text: `123456 · Test Shop · 100.50 THB`; with an empty merchant `123456 · 100.50 THB`.
  - `pull_failed` error text: `A phone gave no usable answer, so its connection was closed.`
  - `pull_failed` guidance: `Connect to the phone again to retry.`
  - Page: a merchant `<b>x</b>` appears as text and creates no element; pressing `Refresh codes` posts one `pull_request`; after expiry the list shows `No recent codes.`; a `visibilitychange` to visible after a delayed timer does the same.
- [ ] **Step 2: Run** `npx vitest run test/connector/view-model.test.ts test/delivery/connector-pull.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add a section `Recent codes` with `<ul id="recent-codes">` to `connector.html`, and build rows with `textContent`. Extend the focus handling of `renderConnections` to the new button. Register `visibilitychange` in the bootstrap and remove it in `onPageHide`.
- [ ] **Step 4: Run** `npm test`, `npm run build` and `npm run test:connector-browser`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): show recent codes and the result of each pull`

### Task 9 (tasks.md 3.1): Loopback

**Files:**
- Create: `TEST/session/loopback/DeliveryLoopbackMain.kt`, `WEB/test/delivery/loopback.test.ts`
- Modify: `WEB/test/gate-b/transport.ts` (`main: 'delivery'`), `build.gradle.kts` (add the test to `sessionLoopbackCheck`), `WEB/package.json`

**Interfaces:**
- Consumes: the real `DesktopDeliveryCoordinator`, `OtpPullHandler`, `PhoneSessionEngine`; the real `ClientSessionEngine`, `PullClient`, `OtpHistory`
- Produces: child commands `offer <code>`, `policy <unlocked_only|display_on|always>`, `phone <interactive> <unlocked>`, `advance <seconds>`, `sharing <on|off>`, `forget-peer`, `new-session`; each answers with one stderr line `delivery: ok <command name>`

- [ ] **Step 1: Write the Kotlin main** after `GateBLoopbackMain`: the same frame protocol, one manual clock for the coordinator, and the engine clock fixed at 0. Build `SettingsRepository` over an in-memory `DataStore`, and use a settable `PhoneStateSource`. `offer` uses merchant `Test Shop` and THB 100.50. `sharing off` also ends the open session, as the service does.
- [ ] **Step 2: Write the test.** As in `records-journey.test.ts`, it skips without the class path and fails when `VELES_LOOPBACK_REQUIRED=1`. Client clocks are manual and advance together with the child's.

| Case | Assertion |
|---|---|
| events | two offers, open: both in the history with the right code, merchant and amount; two acks sent |
| repeat | pull again: still two, expiry not later |
| blocked, then unlocked | locked: state `blocked`, no protected record of type `0x0202`; unlocked: the event arrives with the id a later pull also shows |
| empty | `always`, no offer: state `empty` |
| eviction | six offers: codes 2 to 6 |
| expiry | advance 600 s: the phone returns none and the history is empty |
| lost answer | drop the answer frame, open a new session: the events arrive, one entry each |
| lost acknowledgement | do not deliver the ack frames, open a new session: the same ids, no duplicate |
| stale record | feed an answer of the old session to the new client engine: it ends and the history is unchanged; feed an old `pull_request` to the new phone session: it closes and sends no protected record |
| sharing off | the session closes; nothing is received |
| unknown peer | `forget-peer`, then connect: generic rejection, no protected record |

- [ ] **Step 3: Run** `./gradlew sessionLoopbackCheck` from the root. Expected: PASS, and the report lists the new file as run, not skipped.
- [ ] **Step 4: Commit** `test(android): pull OTP events across both endpoints`

### Task 10 (tasks.md 4.1): Documentation

**Files:**
- Modify: `docs/android.md`, `docs/otp-12-gate-b-runbook.md`, `docs/rfcs/2026-08-21-otp-external-devices.md`

- [ ] **Step 1: `docs/android.md`.** Replace "Nothing is sent yet: transfer to a desktop is a later task." with: a paired computer can pull the events over the protected session; the three answers; that a pull and an acknowledgement remove nothing; and that release builds cannot pair until Gate B is accepted.
- [ ] **Step 2: Runbook.** Disarming returns pulls to the production handler, not to probe mode. In `fixture-retention-expiry` step 5 and its lists, `pull answered=probe` becomes `pull answered=buffer`, and the pull then returns the phone's real recent events or none. State that `pull()` needs exactly one event, that both hooks hide real codes, and that Chrome now pulls once by itself after each connection, so a run counts that pull too.
- [ ] **Step 3: Add to the RFC's Status section**, after the entry of 2026-12-23:

> Amended on 2026-12-24 (owner decision, given in the OTP-14 task thread; not a GitHub approval): OTP-14 may
> send real OTPs before Gate B is accepted. The waiver covers OTP-14 only, in builds that can pair, which are
> debug builds today. Gate B stays `OPEN` in `docs/gate-b/matrix.json` and must be accepted before a release
> build can pair a computer. This replaces the condition on OTP-14 in the entry of 2026-12-23. OTP-15 needs
> its own decision.

- [ ] **Step 4: Run** from the root `python3 docs/checks/check_site.py --root .`, `python3 -m unittest discover -s docs/checks -p 'test_*.py'` and `node --test protocol/checks/gate-b-journeys.test.mjs protocol/checks/gate-b-matrix-journeys.test.mjs`. Expected: no finding, all pass.
- [ ] **Step 5: Commit** `docs(android): describe the protected pull`

### Task 11 (tasks.md 5.1): Checks

- [ ] **Step 1: Run** from the root `node .agents/harness/verify-gate/cli.mjs run turn-end` and `./gradlew sessionLoopbackCheck`; from `android/` `./gradlew testDebugUnitTest detekt lintDebug :app:assembleRelease :app:releaseHookGuard`; from `web-extension/` `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:bundle` and `npm run test:connector-browser`. Expected: all pass. Fix what fails, and never weaken a check.

### Task 12 (tasks.md 5.2): Phone and Chrome on Windows

Load the `homepc` skill first. Use the NE2215, because it has a lock screen. Drive the phone with the bound device tools; use `adb` for install, broadcasts, posting, logs and scans.

- [ ] **Step 1: Phone.** Build, install and prepare the fixture package `me.nagaev.veles.otp23` exactly as Task 10, Steps 1 and 2, of `openspec/changes/archive/2026-12-23-otp-13-memory-buffer-delivery-policies/plan.md` says, including the certificate comparison and the clean `git status`. On a signer mismatch stop and ask.
- [ ] **Step 2: Chrome.** Load the development build of this commit in a dedicated profile with the registered native host, as `docs/otp-12-gate-b-runbook.md` "Common commands" and `docs/otp-10-physical-runs.md` describe. Pair through the debug pairing screen and panel. Never write a pairing code, key or installation id into a record.
- [ ] **Step 3: Run the scenarios**, posting test notifications with a new six-digit code each time:

| Scenario | Expected |
|---|---|
| One OTP, phone unlocked, connect | the page shows the code without a click; the local notification appears as before |
| Refresh twice | still one line |
| New OTP, phone locked, refresh | the text for a locked phone; the older code stays |
| Unlock, refresh | the new code appears |
| No live OTP, refresh | `No recent codes on this phone.` |
| Six OTPs, refresh | five lines, the oldest missing |
| Turn Bluetooth off, post one OTP, turn Bluetooth on, start sharing on the phone again, and choose Connect if the automatic attempts have ended | the code appears without a press of `Refresh codes` |
| Wait for expiry with the tab in the background, return | no code is shown |
| Close and reopen the connector tab before expiry | the code returns after the reconnect |
| Seed the Gate B fixture, `velesDebug.pullAll()`, then disarm and pull | five synthetic events; then `pull answered=buffer` |
| Revoke the computer on the phone, refresh and connect again | the session ends; the generic failure; no new code |
| Revoke the phone in Chrome while a code is shown | the code disappears |

- [ ] **Step 4: Scan.** For each code and the merchant, search the app's data directory (`run-as … grep -r -a -l`), the log of the app's processes, the page's diagnostics, and `chrome.storage.local`, `sync` and `session`. Expected: no hit.
- [ ] **Step 5: Restore** the phone's settings and listener access, remove the test pairing on both sides and stop sharing. Record commit, phone, Android, Windows and Chrome versions and each result for the pull request.

### Task 13 (tasks.md 5.3): Chrome on macOS

- [ ] **Step 1: Run** `homepc --host mac status`. The Mac cannot be woken remotely. When it is away, ask the owner as `task-run`'s Park says; never report this run as done.
- [ ] **Step 2: Repeat** these scenarios of Task 12 with the signed test host that `native-bridge/host/scripts/macos-test-bundle.sh` builds: connect with one OTP, locked refresh, unlock and refresh, reconnect, revoke. Record the same facts, then restore and run `homepc session end` and `homepc --host mac session end`.

## After the archive step

The archive creates the main specs `otp-protected-pull` and `otp-chrome-history`. On the same branch, before the pull request is ready:

- create `docs/dev/specs/otp-protected-pull.mdx` and `docs/dev/specs/otp-chrome-history.mdx` in the form of `docs/dev/specs/otp-delivery-policy.mdx`, titled "OTP protected pull" and "OTP Chrome history";
- add both to the group "OTP delivery" in `docs.json`;
- fill the `Purpose` of both main specs from the capability lines in `proposal.md`;
- `git add` the files, run `python3 docs/checks/check_site.py --root .` (expected: no finding for them), and commit `docs(docs): publish the OTP pull capability pages`.
