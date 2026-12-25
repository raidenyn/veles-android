Planning: detailed

# OTP-15 Protected Push Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax. The change's apply phase chooses the executor; `brainstorm.md` records it.

**Goal:** The phone sends each new eligible OTP to every connected computer, repeats it until that computer acknowledges it or gives up, and repairs a loss through a reconnect and a pull.

**Architecture:** The transport declares session callbacks and one operation that runs a callback in the session's step and seals its result. The delivery package adds a queue of event ids and a worker per session, and a fan-out that listens to the buffer. In Chrome the existing `PullClient` also becomes the one handler of `push_event`.

**Tech Stack:** Kotlin, coroutines, Hilt, JUnit 4, Robolectric; TypeScript, Vitest; Gradle for the loopback.

**Spec:** `proposal.md`, `design.md` (D1 to D12) and `specs/*/spec.md` in this folder; RFC section `### OTP-15`; `protocol/docs/veles-v1.md` OTP2-REC-013 and 030 to 035.

## Global Constraints

- The protocol text and `protocol/v1/` are frozen. The only change under `protocol/` is one entry of `conformance/otp-09-scenarios.json`.
- Acknowledgement limit 10 000 ms monotonic; at most 3 retransmissions (4 sends); 1 unanswered push and 16 references per session.
- No code, merchant or amount in a log, diagnostic, exception text, file or browser storage. Phone log lines are exactly those of design D11.
- Never relax the sequence check. Never end the session because retransmissions are used up.
- No new dependency or permission. No copy, badge, notification or styling work.
- Tests never sleep and never read a real clock (`.agents/rules/repo-no-time-based-tests.md`); Kotlin worker tests use `runTest` with its virtual time and an injected `DeliveryClock`.
- detekt reports 8 or more parameters (so at most 7), 140 columns, 15 functions per class. Cognitive complexity at most 15 per new function; a listed one may not get worse. After a split run `python3 -I verify/complexity/cli.py update` and commit the file.
- New Vitest files must be added to the `test` script in `web-extension/package.json`.
- Commits are `type(scope): description`. Android Gradle commands run from `android/`, npm commands from `web-extension/` after `./gradlew rustWasm` at the root.

Path shorthands: `MAIN` = `android/app/src/main/java/me/nagaev/veles`, `RELEASE`, `DEBUG`, `TEST`, `TESTDEBUG` = the same package under `src/release`, `src/debug`, `src/test`, `src/testDebug`, `WEB` = `web-extension`.

## Review Focus

- The phone locks while a second code waits behind an unanswered push: the second code never leaves as a push (Task 4).
- The acknowledgement arrives before the worker continues after its send: the push is settled, not repeated (Task 4).
- The user removes a computer while the phone reads the policy for a push to it: the removal still completes (Task 3).
- A push is lost and the user presses "Refresh codes" before the repeat: Chrome recovers instead of showing an error (Task 8).
- One computer sleeps with its link half open while another is in use: the second gets every code at once (Tasks 4, 15).

## Dependencies and intermediate states

Tasks 1 to 4 add phone code that nothing calls. Task 3 changes a constructor parameter of `SessionHost` and moves its callers in the same commit. Task 5 turns pushes on in the phone app: until Task 6, a production extension still ends its session on a push, and a development one is served by the probe. Nothing is released in between. Task 6 moves the push from the probe to the connector in one commit, because a composite calls both handlers and both would acknowledge. Until Task 8 a push that Chrome never received leaves it disconnected. Task 9 needs Tasks 5 and 6. Tasks 13 to 15 need everything before them. The verify gate runs after every ticked task, so every task ends with all tests passing.

---

### Task 1 (tasks.md 1.1): Encoder

**Files:**
- Modify: `MAIN/delivery/OtpRecordCodec.kt`
- Test: `TEST/delivery/OtpRecordCodecTest.kt`

**Interfaces:**
- Produces: `OtpRecordCodec.pushEvent(installationId: ByteArray, event: LiveOtpEvent): ByteArray` and `OtpRecordCodec.policyNotice(policy: DeliveryPolicy, state: PhoneState): ByteArray`

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `push body is one event without a count` | for the three `enc-body-otp-event-*` fixtures the existing test uses: the result equals `input.bytes` |
| `push refuses a wrong installation id length` | 15 bytes: `IllegalArgumentException` without event content |
| `notice of an eligible phone` | `ALWAYS`, not interactive, not unlocked: `02 04`; the shared `enc-body-phone-policy-state-always-eligible` bytes for its state |
| `notice of a blocked phone` | `UNLOCKED_ONLY`, interactive, not unlocked: `00 01`; bit3 is clear in every combination of policy and state, and bit2 equals `policy.allows(state)` |

- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*OtpRecordCodecTest'`. Expected: FAIL, unresolved references.
- [ ] **Step 3: Implement** by sharing the private `event(...)` and one private flags function with `blockedReport`, whose behaviour stays.
- [ ] **Step 4: Run** the same command and `./gradlew detekt`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): encode pushed events and policy notices`

### Task 2 (tasks.md 1.2): Push queue and the shared trace

**Files:**
- Create: `MAIN/delivery/PushQueue.kt`
- Test: `TEST/delivery/PushQueueTest.kt`
- Modify: `TEST/session/ScenarioConformanceTest.kt`, `WEB/test/session/scenarios.test.ts`, `protocol/conformance/otp-09-scenarios.json`

**Interfaces:**
- Produces, all calls thread-safe under one private lock:

```kotlin
internal const val PUSH_ACK_TIMEOUT_MILLIS = 10_000L
internal const val PUSH_MAX_RETRANSMITS = 3
internal const val PUSH_QUEUE_MAX = 16

internal class PushQueue(private val clock: () -> Long) {
    val idle: StateFlow<Boolean>
    fun add(id: String): Boolean      // true for a known id
    fun due(): String?
    fun sent(id: String): Int         // number of sends so far, 1 for the first; 0 after close()
    fun giveUp(): String?
    fun drop(id: String)
    fun settle(id: String): Boolean
    fun close()
}
```

- [ ] **Step 1: Write the failing queue tests**

| Test | Assertion |
|---|---|
| `first id is due at once` | `add("a")`, `due() == "a"`; still `"a"` before `sent` |
| `one unanswered push at a time` | `a` sent, `b` added: `due() == null`; after `settle("a")`: `"b"` |
| `repeats after ten seconds` | sent at 0: at 9 999 `null`, at 10 000 `"a"`; `sent` returns 2 |
| `gives up after three repeats` | sends at 0, 10 000, 20 000, 30 000; at 39 999 `giveUp() == null`; at 40 000 `due() == null`, `giveUp() == "a"`, then `due()` is the next id |
| `seventeenth id is refused` | one unanswered and 15 waiting: `add` returns false; the 16 others stay in order |
| `known id is not added twice` | waiting or unanswered: true, sent once |
| `settle of a waiting id` | removes it and returns false |
| `settle of an unknown id` | false, nothing changes |
| `idle follows the unanswered push` | true, `sent` → false, `settle`, `drop` and `giveUp` → true |
| `closed queue stays empty` | after `close()`: `idle` true, `add` false, `due` null, `sent` 0 and `idle` still true |

- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*PushQueueTest'`. Expected: FAIL.
- [ ] **Step 3: Implement** `PushQueue`. The 16 count the unanswered id too.
- [ ] **Step 4: Run** it again. Expected: PASS.
- [ ] **Step 5: Turn the trace on.** Set `st-rec-push-retransmit-drops-after-max` to `"execute"` in the inventory and change the count of executed entries from 23 to 24 in `inventoryCoversEveryFixtureId` of both runners (Kotlin and TypeScript). Run `./gradlew testDebugUnitTest --tests '*ScenarioConformanceTest'`. Expected: FAIL, unmapped event `push_retransmit`.
- [ ] **Step 6: Drive the trace with the real queue.** `PhoneSession` gets one `PushQueue` on the scenario clock. A sent `push_event` step adds and marks its event id. `push_retransmit`, in a function of its own, asks `giveUp()` first and then `due()`; a due id is sent again through the engine with the same event id, and a given-up id is remembered as dropped. The last step pushes a new event id. Map `push_retransmitted` (more than one `push_event` sent by a `push_retransmit` step or one such step that sent) and `push_queue_dropped` (an id was given up while the session was open) in a new function reached from the `else` of `removalObservation`, so `record` and `observe` do not get more complex. Correct the text of the class comment that lists deferred work, if it names this trace.
- [ ] **Step 7: Run** `*ScenarioConformanceTest`, `*PushQueueTest`, `./gradlew detekt`, from the root `python3 -I verify/complexity/cli.py show` on the changed files, and from `WEB` `npx vitest run test/session/scenarios.test.ts`. Expected: PASS; the TypeScript runner counts the trace as a phone scenario.
- [ ] **Step 8: Commit** `feat(android): add the push queue and run its shared trace`

### Task 3 (tasks.md 1.3): Send step and session callbacks

**Files:**
- Modify: `MAIN/session/DeliveryRecords.kt`, `MAIN/sharing/SessionHost.kt`, `MAIN/sharing/SharingService.kt`, `verify/complexity/baseline.tsv` (by its tool)
- Test: `TEST/sharing/SessionHostPushTest.kt` (new), `TEST/sharing/SessionHostRemovalTest.kt`; the existing callers of `SessionHost(` that pass `onSessionClosed`

**Interfaces:**
- Produces: `RecordSender` and `SessionEvents` exactly as in design D1. `SessionHost` takes `events: SessionEvents = object : SessionEvents {}` in the place of `onSessionClosed`. `DeliveryRecordHandlerFactory` stays until Task 5.

- [ ] **Step 1: Write the failing tests** with the helpers of `SessionHostTest`

| Test | Assertion |
|---|---|
| `opened once for a full session` | `opened` runs once with the session id prefix in hex, after the unprompted records were sent; not for `activation_recovery` |
| `closed for every authenticated session` | disconnect, `closePeer` and `shutdown` each give one `closed` with the same id |
| `records are built inside the step` | an inbound handler suspends; `sender.send { … }` is called; its callback has not run; after the handler ends it runs and its two records are on the wire in order with consecutive sequence numbers |
| `an empty list sends nothing` | result false, session open, next sequence unchanged |
| `an ended session does not run the callback` | after a disconnect: false, callback not called |
| `session that ends during the callback sends nothing` | the callback suspends, the link drops, the callback returns a record: false, no send, body is zeros |
| `removal requested while the callback runs` | the callback suspends, `requestRemoval` is called and its `settled` returns at once, the callback returns a record: `send` is false, the body is zeros, no push is on the wire, `removal_request` follows and a valid response gives `REMOVED` |
| `transport refusal ends only this session` | `send` returns false for one of two sessions: that session closes, the other sends |
| `a requested removal refuses the callback` | `requestRemoval` waits in `settled`; `sender.send` gives false and the callback does not run |
| `removal waits for settled` (removal test) | with `settled` suspended no `removal_request` is sent; after it returns the request is sent, and a valid response gives `REMOVED` |
| `link lost while waiting for settled` | `KEPT_NO_RESPONSE`, nothing sent |
| `cancelled while waiting for settled` | a later `requestRemoval` sends a request again |

- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*SessionHost*'`. Expected: FAIL to compile.
- [ ] **Step 3: Implement** in `SessionHost`:
  - a common base for `Step.Application` and the new `Step.Prepared(records, result)`, so admission, registration, failure on teardown and result handling are one code path; move the present `is Step.Application` branch out of `handleStep` into it;
  - the prepared branch of design D2 with both checks of `live.removal`, using `sendUnprompted`;
  - the authentication branch of `apply` moves into one function that marks, sends the unprompted records and, for `FULL`, calls `events.opened` with a sender bound to that generation;
  - `requestRemoval` by design D7: register `live.removal`, `events.settled(id)`, then queue `RemovalStart`; reset `live.removal` when the wait is cancelled.
- [ ] **Step 4: Keep the service unchanged in behaviour:** `SharingService` passes an object whose `closed` does today's two actions.
- [ ] **Step 5: Run** the tests, `./gradlew detekt` and `python3 -I verify/complexity/cli.py update` from the root. Expected: PASS; the entry of `SessionHost.handleStep` gets lower and none gets higher.
- [ ] **Step 6: Commit** `feat(android): let a session build records in its own step`

### Task 4 (tasks.md 1.4): Push session, fan-out and coordinator

**Files:**
- Create: `MAIN/delivery/PushSession.kt`, `MAIN/delivery/PushFanOut.kt`
- Modify: `MAIN/delivery/DesktopDeliveryCoordinator.kt`, `MAIN/delivery/OtpEventBuffer.kt`, `MAIN/delivery/OtpPullHandler.kt`
- Test: `TEST/delivery/PushSessionTest.kt`, `TEST/delivery/PushFanOutTest.kt`, `TEST/delivery/DesktopDeliveryCoordinatorTest.kt`, `TEST/delivery/OtpPullHandlerTest.kt`, `TEST/sharing/TransportBoundaryTest.kt`
- Modify for the new handler parameter, with an observer that does nothing: `MAIN/delivery/di/DeliveryModule.kt`, `TEST/session/loopback/DeliveryLoopbackMain.kt`, `TESTDEBUG/session/GateBLoopbackMain.kt`, `TESTDEBUG/debugprobe/GateBPullRouterTest.kt`

**Interfaces:**
- Consumes: Tasks 1 to 3
- Produces:

```kotlin
/** Public, because the public coordinator implements it. */
interface PushSource {
    suspend fun event(id: String): DeliveryDecision
    /** Policy and phone state now, without events. */
    suspend fun observe(): DeliveryDecision
}
// DesktopDeliveryCoordinator : OtpMessageHandler, PushSource
fun addListener(listener: (String) -> Unit)
fun removeListener(listener: (String) -> Unit)

internal class PushSession(
    installationId: ByteArray, sender: RecordSender, source: PushSource,
    allowed: () -> Boolean, clock: () -> Long, log: (String) -> Unit,
) {
    suspend fun run()
    fun add(id: String)
    fun acknowledge(id: String)
    /** The next push is preceded by a new policy notice. */
    fun forgetNotice()
    suspend fun settled()
    fun wake()
    fun close()
}

internal class PushFanOut(
    source: PushSource, installationId: () -> ByteArray, allowed: () -> Boolean,
    clock: () -> Long, scope: CoroutineScope, log: (String) -> Unit,
) : SessionEvents, PullObserver {
    fun offer(id: String)
    /** Makes every worker look at the clock now; for tests with a manual clock. */
    fun wake()
}

// OtpPullHandler: new constructor parameter after `recent`; PullObserver as in design D6
observer: PullObserver
```

- [ ] **Step 1: Write the failing session tests**, with a sender that runs the callback and records the result, and a settable source

| Test | Assertion |
|---|---|
| `notice comes first` | `run()` sends one `phone_policy_state`; with sharing disabled it sends nothing |
| `push carries the lifetime left now` | the source returns 599, then 589 for the repeat; the bodies hold those values and the same event id |
| `no second notice without a change` | two pushes, one notice; state changed in between: notice, then push, in one send |
| `new notice after a blocked pull` | `forgetNotice()` with the state unchanged: the next push is preceded by a notice |
| `blocked before its turn` | `b` waits behind `a`, the source turns `Blocked`, `a` is settled: no push of `b`, log `push dropped=blocked` |
| `blocked before a repeat` | after 10 s nothing is sent and `settled()` returns |
| `gone event is skipped` | an empty decision for `b`: `c` is sent next |
| `held back` | `allowed()` false at send time: dropped |
| `acknowledged inside the send` | the sender calls `acknowledge(id)` before it returns: the push is settled and never repeated |
| `refused send` | the sender returns false without running the callback: reference dropped, `settled()` returns |
| `settings failure` | the source throws `IOException("123456")`: nothing sent, the worker goes on, the log line has `IOException` and not the message |
| `three repeats, then the next event` | with virtual time and the clock at 0, 10, 20, 30, 40 s: four sends of `a`, then `b` |
| `no wake-ups while idle` | with nothing unanswered, `advanceTimeBy` one hour runs no send and leaves no scheduled delay |

- [ ] **Step 2: Write the failing fan-out tests**

| Test | Assertion |
|---|---|
| `every open session gets the event` | two sessions, one offer: one push each, same event id |
| `blocked when offered` | no push, also not after the source turns eligible |
| `session opened after the offer` | gets nothing |
| `one silent session` | session A never acknowledges, B acknowledges at once; three offers: B has all three before the clock moves |
| `a sender that never returns` | A's sender suspends for ever: B is served; `offer` returned at once |
| `closed session` | after `closed(A)`: A's worker ended, `settled(A)` returns, `acknowledged(A, id)` changes nothing in B |
| `acknowledgement of another session` | an ack on B does not settle A |
| `full channel` | more offers than its 16 places while the source is suspended: `offer` never blocks, log `push skipped=busy` |
| `identity of a wrong size` | `opened` starts no worker |
| `logs hold no content` | all log lines of the tests match the forms of design D11 |

- [ ] **Step 3: Write the failing coordinator and handler tests:** a listener gets the id of an added event, which `event(id)` finds; none for `DUPLICATE`, `REJECTED` or while sharing is disabled; none after `removeListener`; the listener is called without the lock, so it can call `bufferedCount()` from another thread; a throwing listener does not stop the next one. The handler calls `observer.acknowledged` with its session's id in hex and the event id for a valid body, and not for a body it refuses; it calls `observer.blocked` once for a blocked pull and for no other answer.
- [ ] **Step 4: Run** `./gradlew testDebugUnitTest --tests '*delivery*'`. Expected: FAIL.
- [ ] **Step 5: Implement** by design D3 to D6. `OtpEventBuffer` gets `fun newestId(): String?`; the coordinator reads it under its lock directly after `ADDED`. `queue.sent(id)` is called inside the callback, before it returns the records. The worker waits on a conflated wake channel, with a 1 000 ms limit only while a push is unanswered. Rethrow `CancellationException`.
- [ ] **Step 6: Extend `allowedIntoTransport`** with exactly the `session.*` names that `PushSession.kt` and `PushFanOut.kt` import (`RecordSender`, `RecordType`, `UnpromptedApplication`, `SessionEvents`). Keep `otherDeliveryFilesUsingTheTransportAreFound`.
- [ ] **Step 7: Run** the same tests, `*TransportBoundaryTest` and `./gradlew detekt`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(android): queue new OTP events for every connected computer`

### Task 5 (tasks.md 1.5): Wiring

**Files:**
- Modify: `MAIN/session/DeliveryRecords.kt`, `MAIN/delivery/di/DeliveryModule.kt`, `MAIN/sharing/SharingService.kt`, `RELEASE/session/BuildSessionExtensions.kt`, `DEBUG/session/BuildSessionExtensions.kt`, `TEST/sharing/TransportBoundaryTest.kt`
- Test: `TEST/delivery/DeliveryRecordsTest.kt` (new), `TESTDEBUG/session/` for the debug gate, existing service and router tests

**Interfaces:**
- Consumes: `PushFanOut`, `OtpPullHandler`, `SessionEvents`
- Produces: `DeliveryRecords` and `DeliveryRecordsFactory` as in design D1, replacing `DeliveryRecordHandlerFactory`; `BuildSessionExtensions.pushAllowed(): Boolean`

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `offer to acknowledgement` | factory output with a real coordinator, the real `SessionHost` and an authenticated `TestClient`: one offered OTP arrives as `push_event`; after the client's `event_ack`, 60 s of virtual time bring no repeat |
| `local path is unchanged` | through `DeliveringOtpMessageHandler`, a factory whose sender throws leaves the local handler's one call |
| `stop` | after `stop()` an offer reaches no session, and the coordinator holds no listener |
| `debug gate` | fixture armed: `pushAllowed()` false; disarmed or absent: true. The release version is always true (release unit test, or an assertion in the existing release guard test) |

- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** In `SharingService.sessionHost()` create the scope first, then `deliveryRecords().create(identities::currentOrEmpty, scope, BuildSessionExtensions::pushAllowed)`. Pass `delivery.handler` to the handler composition and an events object that forwards all three calls to `delivery` and keeps the two close actions. `shutdownSessions()` calls `delivery.stop()` before the host shuts down. Update the boundary list for the renamed factory.
- [ ] **Step 4: Run** `./gradlew testDebugUnitTest testReleaseUnitTest detekt lintDebug` (leave out `testReleaseUnitTest` when the project has no such task) and `./gradlew sessionLoopbackCheck` from the root. Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): push new OTP events to connected computers`

### Task 6 (tasks.md 2.1): Chrome push

**Files:**
- Modify: `WEB/src/delivery/pull.ts`, `WEB/src/delivery/history.ts`, `WEB/src/debug/probe.ts`
- Test: `WEB/test/delivery/push.test.ts` (new, add to `package.json`), `WEB/test/delivery/history.test.ts`, `WEB/test/debug-probe.test.ts`, `WEB/test/bundle.test.ts` when its file list changes

**Interfaces:**
- Produces: `OtpHistory.arrived(opened: PullAnchor): PullAnchor` (current clocks, the generation numbers of `opened`); `PullState` gains `{ kind: 'pushed' }`; `PullClient.handlerFor(...)` also handles `RecordType.PUSH_EVENT`

- [ ] **Step 1: Write the failing tests** with the helpers of `pull.test.ts`

| Test | Assertion |
|---|---|
| `stores, then acknowledges` | at the time of the one `event_ack` reply the history already holds the event; the ack body is phone id + event id |
| `lifetime counts from arrival` | session opened at 0, push with 60 at 100 s: live at 159 s, gone at 160 s |
| `repeat` | same event with 50 left, pushed again with 55: one entry, original expiry, second ack |
| `lifetime 0` | acknowledged, not stored, state unchanged |
| `malformed` | lifetime 601, trailing byte, and another phone's id: each rejects with `SessionReject`, stores and acknowledges nothing, calls `onFailed` once |
| `during a pull` | the pull stays `pulling`; its later answer settles it; one entry |
| `revoked phone` | `history.removePhone(id)` after the session opened, then a push: nothing stored, no ack, no `onFailed` |
| `state` | with no pull outstanding the state is `pushed`, also after `empty` and `blocked` |
| `history.arrived` | keeps the generations and reads both clocks; a wall clock step back empties the history as `begin` does |
| `probe observes` | a synthetic push through the composed handler gives exactly one ack and one readout; a real event no readout; a malformed push no readout and a rejected record |

- [ ] **Step 2: Run** `npx vitest run test/delivery/push.test.ts test/delivery/history.test.ts test/debug-probe.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** by design D8 and D9. The session stores `history.begin(phoneId)` when it opens. Take the arrival anchor before decoding. In the probe remove the reply, the `EVENT_ACK` constant and the unused import.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run test:bundle`. Expected: PASS. Update tests that expect a production `push_event` to end the session only where they compose the delivery handler; engine tests without a handler stay.
- [ ] **Step 5: Commit** `feat(web-extension): receive pushed OTP events`

### Task 7 (tasks.md 2.2): Page

**Files:**
- Modify: `WEB/src/connector/view-model.ts`
- Test: `WEB/test/connector/view-model.test.ts`, `WEB/test/delivery/connector-push.test.ts` (new, add to `package.json`; share the helpers `open`, `takeAck`, `lose`, `reconnect` of `connector-pull.test.ts` by moving them to `WEB/test/delivery/connector-fixture.ts`)

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `pushed text` | state `pushed` gives `Received a new code.` |
| `push appears without a click` | after an empty pull a push arrives: the model's `recentCodes` has the code, the row text changed, one ack was sent |
| `two phones` | a malformed push of the first ends its session with the `pull_failed` error; a push of the second is stored and acknowledged |
| `malformed push does not reconnect` | `expectNoRecovery` |
| `lost acknowledgement` | push, the phone closes the link (`lose`), reconnect, a pull with the same event: one entry |
| `revoked phone gets nothing back` | revoke while a push is processed: `recentCodes` is empty and no reconnect starts |

- [ ] **Step 2: Run** both files. Expected: the text and the row tests FAIL. A test of the present recovery that already passes is evidence; keep it.
- [ ] **Step 3: Implement** the new case in `pullText`.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): show pushed codes`

### Task 8 (tasks.md 2.3): Reconnect after a broken sequence

**Files:**
- Modify: `WEB/src/connector.ts`, `WEB/src/connector/sessions.ts`, `WEB/src/delivery/pull.ts`, `verify/complexity/baseline.tsv` (by its tool)
- Test: `WEB/test/delivery/broken-sequence.test.ts` (new, add to `package.json`, on `connector-fixture.ts`), `WEB/test/delivery/pull.test.ts`

**Interfaces:**
- Produces: `SessionManager` callback `onSessionEnded(handle: string, reason: string, removing: boolean)`, with `removing` read before `terminate` settles the removal; `PullClient.has(handle: string): boolean`; `PullClientDeps.onAnswered(handle: string): void`, called when a pull is settled by events or by a blocked report; `record_invalid` in `INTERRUPTIONS`; in `ConnectorApp` `brokenRecordHandles: Set<string>` and `brokenRecordCounts: Map<string, number>` by peer id, with the limit `RECONNECT_MAX_ATTEMPTS`

- [ ] **Step 1: Write the failing tests.** In each, Chrome itself ends the session, so the port gets a `disconnect` request and the test answers it with `disconnected`; do not use `lose`.

| Test | Assertion |
|---|---|
| `lost push` | opening pull answered; the phone skips sequence 2 and sends sequence 3: the session ends, no `pull_failed` error, the reconnect opens a new session, and its pull stores the event |
| `gap found by a refresh` | a push is lost, the user refreshes, the answer has the next number: the pull rejects as interrupted, no `pull_failed` error, reconnect |
| `gap during the opening pull` | reconnect |
| `repeated and reordered record` | the same frame twice, and two frames in the wrong order: each reconnects, and nothing of the bad record is stored |
| `limit` | four sessions in a row end by a gap before their pull is answered: three reconnects, then none after 60 s |
| `answered pull renews the count` | two broken sessions, one answered pull, three more broken ones: each reconnects |
| `connect by hand renews the count` | after the limit a manual connect and one more broken session: reconnect |
| `user disconnect wins` | the user disconnects while the link is closing: no reconnect |
| `connect after a user disconnect` | disconnect, connect by hand, authenticated; then (a) a broken sequence, (b) in a second run a lost link (`lose`): both reconnect |
| `failed connect lifts nothing` | disconnect, connect by hand, the authentication fails: `expectNoRecovery` |
| `removal response shows the gap` | a push is lost, the user removes the phone, the phone's `removal_response` has the next number: no reconnect and no scan |
| `removal timeout` | no reconnect |
| `revoked while closing` | broken sequence, the peer is revoked before `disconnected` arrives: no reconnect and no `start_scan` |
| `other reasons` | malformed push, `app_error`, identity reset and store failure: `expectNoRecovery` |
| `second phone` | the other phone's session stays open and its events stay |

- [ ] **Step 2: Run** `npx vitest run test/delivery/broken-sequence.test.ts test/delivery/pull.test.ts`. Expected: the reconnect cases FAIL.
- [ ] **Step 3: Implement** by design D12. Replace the present `onSessionEnded` callback with one method that asks `pulls.has(handle)` before `pulls.sessionClosed(...)`. Move the body of the first loop of `handleChange` into a method for one lost handle, so its complexity falls; keep the order of the exclusions.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, and `python3 -I verify/complexity/cli.py update` from the root. Expected: PASS; the entry of `ConnectorApp.handleChange` gets lower and none gets higher.
- [ ] **Step 5: Commit** `feat(web-extension): reconnect after a broken record sequence`

### Task 9 (tasks.md 3.1): Loopback

**Files:**
- Modify: `TEST/session/loopback/DeliveryLoopbackMain.kt`, `WEB/test/delivery/loopback.test.ts`; for Step 4 `TEST/sharing/GattTransportBudgetTest.kt` and the fragment tests under `native-bridge/host/`

**Interfaces:**
- Consumes: the real `PushFanOut`, `OtpPullHandler`, `PhoneSessionEngine`, `ClientSessionEngine`, `PullClient`
- Produces: the child sends pushes and notices; `advance <seconds>` also calls `PushFanOut.wake()`

- [ ] **Step 1: Kotlin main.** Build the fan-out over the coordinator, with its clock the manual one, and register `offer` as listener. The sender takes one `Mutex` that also guards every engine call of the main loop, runs the callback, and applies `sendApplication` for each record; false when the engine is closed. Call `opened` after `Authenticated`, and `closed` when the session ends by any path. Print log lines as `delivery-log: <line>`.
- [ ] **Step 2: Test client.** A session now also receives notices. Add `receiveAnswer()`, which delivers records until no pull is outstanding, and use it where the present tests wait for a pull's answer; add `receiveUntil(type)`. Tests that keep an answer's bytes must keep the record that settled the pull.
- [ ] **Step 3: Write the cases**

| Case | Assertion |
|---|---|
| push | open, empty pull, `offer`: the code arrives without a request; log `push acked` |
| second push waits | two offers with the client's writes dropped: only the first event arrives before `advance` |
| lost push | take the frame without delivering it; `advance 10`; deliver the repeat: the client session ends; reconnect: the pull returns the event once |
| lost acknowledgement | deliver the push with writes dropped; `advance 10`; deliver the repeat, acknowledge: the phone closes; reconnect: same id, one entry |
| repeated record | deliver the same push frame twice: the client session ends, one entry |
| reordered records | with two frames, deliver the second first: the session ends and nothing is stored |
| never acknowledged | writes dropped, frames not delivered, four times `advance 10`: four push frames, log `push dropped=unacknowledged`, the phone session is open |
| locked before a repeat | push unanswered, `phone false false`, `advance 10`: no frame, log `push dropped=blocked` |
| locked when offered | no push; after the unlock a refresh returns the event |
| expired while waiting | `advance 600`: no push of it, and the pull after a reconnect is empty |
| stale acknowledgement | keep the ack bytes, reconnect, make a new push unanswered, send the old bytes: the phone closes, and no `push acked` appears for the new push |
| revoked | `forget-peer` with a push unanswered: the session closes; a reconnect gets the generic rejection |

- [ ] **Step 4: Cover a lost fragment** in the receivers of both directions: `TEST/sharing/GattTransportBudgetTest.kt` and the tests of `native-bridge/host/src/fragment.rs` or its core. First and last fragment of a three-fragment record arrive without the middle one: no record is delivered. Then a whole record with a new transaction id: it is delivered, or the link was already closed. Name an existing test instead when it proves exactly this.
- [ ] **Step 5: Run** `./gradlew sessionLoopbackCheck` from the root (expected: PASS, nothing skipped), `./gradlew testDebugUnitTest --tests '*GattTransport*'` from `android/` and the host's `cargo test` as `native-bridge/host/AGENTS.md` says.
- [ ] **Step 6: Commit** `test(android): push OTP events across both endpoints`

### Task 10 (tasks.md 3.2): Debug record loss

**Files:**
- Create: `DEBUG/debugprobe/RecordFaults.kt`
- Modify: both `BuildSessionExtensions.kt`, `MAIN/sharing/SharingService.kt`, `DEBUG/debugprobe/DeliveryDebugReceiver.kt`, `android/app/src/debug/AndroidManifest.xml`, `releaseHookForbidden` in `android/app/build.gradle.kts` when the present entries do not cover the new names
- Test: `TESTDEBUG/debugprobe/RecordFaultsTest.kt`

**Interfaces:**
- Produces: `RecordFaults` with `fun arm(record: String?): Boolean`, `fun transport(next: SessionTransport): SessionTransport`, `fun listener(next: ConnectionListener): ConnectionListener`; `BuildSessionExtensions.transport(...)` and `.listener(...)`, which return their argument in release builds; broadcast `me.nagaev.veles.debug.DROP_NEXT` with string extra `record` = `push` or `ack`

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `drops one push` | armed `push`: a heartbeat passes, the next `push_event` is not forwarded and `send` returns true, the one after passes |
| `drops one ack` | armed `ack`: a `pull_request` passes, the next `event_ack` is not forwarded, its bytes are zeros and its admission is released once |
| `handshake frames pass` | frames shorter than a record header and pre-authentication frames pass unchanged |
| `unknown argument` | `arm("x")` and `arm(null)`: false, nothing armed |
| `log lines` | one line when armed, one when dropped, no bytes or ids in them |

- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*RecordFaultsTest'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read the type from the plain header (version and schema byte 1, then the direction byte, then the `u16be` type). Wrap in `SharingService` where the transport and the listener are handed to the host and the GATT server.
- [ ] **Step 4: Run** the test, `./gradlew detekt :app:assembleRelease :app:releaseHookGuard`. Expected: PASS.
- [ ] **Step 5: Commit** `test(android): add a debug command that loses one record`

### Task 11 (tasks.md 4.1): Documentation

**Files:**
- Modify: `docs/android.md`, `docs/otp-12-gate-b-runbook.md`, `docs/rfcs/2026-08-21-otp-external-devices.md`

- [ ] **Step 1: `docs/android.md`.** In "Desktop delivery buffer": a new event is pushed to every open session that the policy allows; the queue holds ids only; the check directly before encryption; 10 seconds and three repeats; what happens on a loss, on both sides; the debug command `DROP_NEXT`. Correct the sentence that a pull and an acknowledgement change nothing: an acknowledgement settles a push.
- [ ] **Step 2: Runbook.** An armed fixture holds real pushes back. The connector, not the probe, acknowledges a push; the probe shows it. Every full session starts with a policy report from the phone.
- [ ] **Step 3: Add to the RFC's Status section**, after the entry of 2026-12-24:

> Amended on 2026-12-24 (owner decision, given in the OTP-15 task thread; not a GitHub approval): OTP-15 may push
> real OTPs before Gate B is accepted, on the same terms as OTP-14: in debug and release builds of the Android app,
> which is not used or published yet, while the production extension has no pairing. Gate B stays `OPEN` in
> `docs/gate-b/matrix.json` and must be accepted before the app is used or published.

- [ ] **Step 4: Run** from the root `python3 docs/checks/check_site.py --root .`, `python3 -m unittest discover -s docs/checks -p 'test_*.py'` and `node --test protocol/checks/gate-b-journeys.test.mjs protocol/checks/gate-b-matrix-journeys.test.mjs`. Expected: no finding, all pass.
- [ ] **Step 5: Commit** `docs(android): describe the protected push`

### Task 12 (tasks.md 5.1): Checks

- [ ] **Step 1: Run** from the root `node .agents/harness/verify-gate/cli.mjs run turn-end`, `./gradlew sessionLoopbackCheck` and the protocol checks (`node --test protocol/checks/*.test.mjs`); from `android/` `./gradlew testDebugUnitTest detekt lintDebug :app:assembleRelease :app:releaseHookGuard`; from `web-extension/` `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` and `npm run test:bundle`. Expected: all pass. Fix what fails, and never weaken a check.

### Task 13 (tasks.md 5.2): Phone and Chrome on Windows

Load the `homepc` skill first. Use the NE2215, because it has a lock screen. Drive the phone with the bound device tools; use `adb` for install, broadcasts, posting, logs and scans.

- [ ] **Step 1: Prepare** the phone and Chrome as Task 12, Steps 1 and 2, of `openspec/changes/archive/2026-12-24-otp-14-protected-pull/plan.md` says, including the certificate comparison. On a signer mismatch stop and ask. Never write a pairing code, key or installation id into a record.
- [ ] **Step 2: Run the scenarios**, posting test notifications with a new six-digit code each time:

| Scenario | Expected |
|---|---|
| Connected, phone unlocked, one OTP | the page shows the code within seconds without a click; the phone's own notification appears as before; log `push sent`, `push acked` |
| Three OTPs in quick order | three lines, one per code |
| Connector tab in the background, one OTP | the code is there on return |
| Phone locked, one OTP | nothing arrives; after the unlock still nothing; Refresh codes shows it |
| Policy `always`, phone locked, one OTP | the code arrives |
| Session open for 5 minutes without traffic, then one OTP | the code arrives |
| Computer disconnected, one OTP, connect | the opening pull shows it |
| Fixture armed, one OTP | no push; the phone's notification appears. Disarm, one OTP: it arrives |
| adb `PUSH`, fixture not armed | the readout shows the synthetic marker; one acknowledgement in the log |
| Remove the computer on the phone directly after an OTP | the removal completes on both sides |
| Revoke the computer on the phone, then one OTP | nothing arrives |

- [ ] **Step 3: Scan.** For each code and the merchant, search the app's data directory (`run-as … grep -r -a -l`), the log of the app's processes, the page's diagnostics, and `chrome.storage.local`, `sync` and `session`. Expected: no hit.
- [ ] **Step 4: Record** commit, phone, Android, Windows and Chrome versions and each result for the pull request. Keep the setup for Task 15.

### Task 14 (tasks.md 5.3): Chrome on macOS and two computers

- [ ] **Step 1: Run** `homepc --host mac status`. When the Mac is away, ask the owner as `task-run`'s Park says; never report this run as done.
- [ ] **Step 2: Repeat** these scenarios of Task 13 with the signed test host that `native-bridge/host/scripts/macos-test-bundle.sh` builds: one OTP, background tab, locked phone, disconnected and reconnect, removal, and the scan.
- [ ] **Step 3: Two computers.** Connect Windows and macOS to the phone at the same time. One OTP: both show it. Revoke one: the other still receives the next OTP.
- [ ] **Step 4: Record** the results apart from the Windows ones.

### Task 15 (tasks.md 5.4): Loss on real devices

- [ ] **Step 1: Run each row on Windows and on macOS**, and record five facts for each: injected fault, time to the repeat or timeout, what was acknowledged and whether the history has one entry, how the recovery ran, and that nothing is left queued (no further `push` line in the log for that event).

| Fault | Expected |
|---|---|
| `DROP_NEXT push`, then one OTP | about 10 s later the session ends, Chrome reconnects without a click, and its pull shows the code |
| `DROP_NEXT ack`, then one OTP | the code shows at once; about 10 s later the session ends, Chrome reconnects, one line for the code |
| Turn the computer's Bluetooth off directly after an OTP, and on again before expiry | the phone's session ends; after the reconnect one line for the code |
| Turn the phone's Bluetooth off with a push unanswered (`DROP_NEXT ack` first) | the phone's own notification for the next OTP is unchanged; sharing resumes after Bluetooth is on again and started |
| Both computers connected, one with Bluetooth off, one OTP | the other shows it at once |

- [ ] **Step 2: Restore** the phone's settings and listener access, remove the test pairings on all sides, stop sharing, and run `homepc session end` and `homepc --host mac session end`.
- [ ] **Step 3: State in the pull request** that Gate B stays `OPEN` and that this run neither fills its matrix nor changes the failed Windows prewarm result of OTP-08.

## After the archive step

The archive creates the main spec `otp-protected-push`. On the same branch, before the pull request is ready:

- create `docs/dev/specs/otp-protected-push.mdx` in the form of `docs/dev/specs/otp-protected-pull.mdx`, titled "OTP protected push", with the capability line of `proposal.md` as its description;
- add it to the group "OTP delivery" in the site's `docs.json`;
- fill the `Purpose` of the main spec from the same line;
- `git add` the files, run `python3 docs/checks/check_site.py --root .` (expected: no finding for them), and commit `docs(docs): publish the OTP push capability page`.
