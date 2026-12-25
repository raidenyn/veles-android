Planning: detailed

# Multi-Peer Isolation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (Execution in `brainstorm.md`: direct). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One phone with several computers and one computer with several phones work independently, a full phone says so, and tests and physical evidence prove it.

**Architecture:** The phone's GATT server reports a refusal as a state that the Connections screen shows. In the extension, the port answers timeouts to their caller only, and the page puts them on the phone's row. Debug-only traces at both ends hold record hashes, which a Python script compares.

**Tech Stack:** Kotlin, Compose, Robolectric, MockK; TypeScript, Chrome MV3, Vitest; Python standard library. No new dependency.

**Spec:** `specs/` and `design.md` in this folder.

## Global Constraints

- `MAIN` = `android/app/src/main/java/me/nagaev/veles`, `TEST` = `android/app/src/test/java/me/nagaev/veles`, `DEBUG` = `android/app/src/debug/java/me/nagaev/veles`, `TESTDEBUG` = `android/app/src/testDebug/java/me/nagaev/veles`, `ANDROIDTEST` = `android/app/src/androidTest/java/me/nagaev/veles`.
- Gradle runs from `android/`, npm from `web-extension/` after `./gradlew rustWasm` in the root and `npm ci`, all else from the root.
- No change in `protocol/`, `rust/` or `native-bridge/`. No new dependency.
- Before a file changes: `python3 -I verify/complexity/cli.py show <files>`. New functions score at most 15, listed ones do not get worse. `runConnectPhone` has 14, `handleClose` 15, `authenticateConnection` 15 and `scheduleAutomaticRecovery` 13: add no branch to them.
- Tests inject clocks and never sleep.
- No code, merchant, installation id, address, pairing code or key in a log, a trace, a notice or a stored record.
- Each new test file of the extension goes into the `test` script of `web-extension/package.json`, which lists files one by one.
- Commit subjects are Conventional Commits; read `.agents/hooked-rules/repo-commit-types.md` before the first commit.

## Review Focus

- The ninth device tries again every few seconds: the text stays, does not flicker, and the eight links see nothing (Task 1).
- A disconnect fails while Bluetooth is off for the page: the page-wide text stays (Task 6).
- A connect times out for a phone whose row the user already chose again: one attempt, one note (Task 5).
- A link is lost while a send waits: the phone reconnects by itself, as today (Task 6).
- A trace starts in the middle of a session: the evaluator reports it instead of passing (Task 10).

## Order

1 before 2 and 8. 4 before 5, 5 before 6, 6 before 7. 3, 9 and 10 stand alone. 11 needs 8 to 10. 12 needs all before it; 13 to 16 need 12, in this order. After Task 4 alone a timed-out connect still shows page-wide through `connectFailureScope`, and a failed disconnect shows page-wide until Task 6; do not push between them.

---

### Task 1 (tasks.md 1.1): The phone reports a refused link

**Files:** Modify `MAIN/sharing/SharingGattServer.kt`, `MAIN/sharing/SharingState.kt`, `MAIN/sharing/DesktopSharing.kt`, `MAIN/sharing/SharingService.kt`; the fakes `FakeDesktopSharing` in `TEST/connections/ConnectionsViewModelTest.kt` and `RouteSharing` in `ANDROIDTEST/connections/ConnectionsRouteTest.kt`. Test `TEST/sharing/SharingGattServerTest.kt`.

**Interfaces — Produces:**

```kotlin
internal class SharingGattServer(
    private val context: Context,
    private val onState: (SharingAvailability) -> Unit,
    private val listener: ConnectionListener,
    /** True when a link is refused because the limit is reached; false when room is there again. */
    private val onRefused: (Boolean) -> Unit = {},
)
// SharingState
private val deviceRefusedMutable = MutableStateFlow(false)
val deviceRefused = deviceRefusedMutable.asStateFlow()
fun updateDeviceRefused(value: Boolean) { deviceRefusedMutable.value = value }
// DesktopSharing
/** A device was refused because the limit is reached, and no connected one has left since. */
val deviceRefused: StateFlow<Boolean>
```

- [ ] **Step 1: Write the failing tests** in `SharingGattServerTest`. Let `start` pass `refusals::add` (`private val refusals = mutableListOf<Boolean>()`).

| Test | Assertion |
|---|---|
| `eightClientsKeepWorkingWhileTheNinthIsRefused` | subscribe `0`..`7`; clear `refusals`; connect `8`: `cancelConnection(8)`, `refusals == [true]`, no `onConnected` for `8`. Then each of the eight writes one record: `records == 8`, each gets one notification, no `cancelConnection` for any of the eight |
| `aFreedSlotIsUsedAgain` | after the refusal disconnect `3`: `refusals.last() == false`; connect and subscribe `8`: admitted, its record is answered |
| `repeatedRefusalsChangeNothing` | connect `8` three times with a `STATE_DISCONNECTED` after each: no `false` in `refusals`, `disconnections` empty |
| `closeEndsTheRefusal` | refusal, then `subject.close()`: `refusals.last() == false` |
| `aClientWithoutCallbacksHoldsBackNobody` | `0` and `1` subscribed; `0` gets a reply whose `onNotificationSent` never comes; `1` writes two records and gets both replies after its own callbacks |

- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.SharingGattServerTest"`. Expected: compile error for the new parameter, then FAIL.
- [ ] **Step 3: Implement.** In `admitLink`:

```kotlin
if (!transport.connect(id)) {
    server?.cancelConnection(device)
    onRefused(true)
    return
}
```

`transport.connect` is false here only for the limit, because a known id returned above. In `remove`, replace `admitted.remove(id)` by `if (admitted.remove(id)) onRefused(false)`. In `close()`, call `onRefused(false)` directly after `admitted.clear()`. In `SharingService` pass `SharingState::updateDeviceRefused` as the last argument. In `AndroidDesktopSharing`: `override val deviceRefused get() = SharingState.deviceRefused`. The fakes get `override val deviceRefused = MutableStateFlow(false)`.
- [ ] **Step 4: Run** the class, then `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.*"` and `./gradlew compileDebugAndroidTestKotlin`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): report a device refused at the connection limit`

### Task 2 (tasks.md 1.2): The Connections screen explains the refusal

**Files:** Modify `MAIN/connections/ConnectionsState.kt`, `ConnectionsViewModel.kt`, `ConnectionsScreen.kt`, `MAIN/common/ui/TestTags.kt`, `android/app/src/main/res/values/sharing.xml`. Tests `TEST/connections/ConnectionsViewModelTest.kt`, `ANDROIDTEST/connections/ConnectionsScreenTest.kt`.

**Interfaces — Consumes:** `DesktopSharing.deviceRefused`. **Produces:** `ConnectionsState.deviceRefused: Boolean = false`, `TestTags.CONNECTIONS_REFUSED = "connections_refused"`, `R.string.connections_device_refused`.

- [ ] **Step 1: Write the failing tests.** View model: the fake's `deviceRefused` true, then false: the state follows; the value at the start is taken into the first state. Screen: `deviceRefused = true` shows the node `CONNECTIONS_REFUSED` with the exact text and a polite live region; `false`: the node does not exist; with 200 % font size the text is not cut (as the existing size tests do it).
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests "me.nagaev.veles.connections.ConnectionsViewModelTest"`. Expected: FAIL.
- [ ] **Step 3: Implement.**

```xml
<string name="connections_device_refused">8 devices are connected, the most that Veles supports. Another device was refused. Disconnect one to connect it.</string>
```

```kotlin
// ConnectionsViewModel: in the first state, and in init
deviceRefused = sharing.deviceRefused.value,
viewModelScope.launch { sharing.deviceRefused.collect { value -> mutable.update { it.copy(deviceRefused = value) } } }
// ConnectionsScreen: in sharing(...), directly after the status item
if (state.deviceRefused) {
    item {
        Text(
            stringResource(R.string.connections_device_refused),
            GUTTER.testTag(TestTags.CONNECTIONS_REFUSED).semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
}
```

- [ ] **Step 4: Run** the unit test, `./gradlew detekt lintDebug`, and `./gradlew connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=me.nagaev.veles.connections.ConnectionsScreenTest` on an emulator (`homepc` skill). Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): say when a device was refused because eight are connected`

### Task 3 (tasks.md 1.3): Two computers on one session host

**Files:** Create `TEST/sharing/MultiPeerIsolationTest.kt`. Take the helpers from `SessionHostPushTest.kt` (`Wires`, `Events`, `Trust`, `host`, `engine`, `authenticate`, `push`); move them into an `internal` file `TEST/sharing/SessionHostFixture.kt` used by both classes, with no change of the existing assertions.

- [ ] **Step 1: Write the tests.** They guard present behaviour, so they are expected to pass; to show that they can fail, break one expectation by hand for each and watch it fail.

| Test | Assertion |
|---|---|
| `two computers get one event under their own keys and numbers` | A gets two pushes, then A and B one more with equal body: the bytes differ, A opens its record at sequence 3, B at sequence 1; A's client cannot open B's record |
| `a record of one session is refused in the other` | a record sealed by A's client arrives on B's generation: only B closes; a heartbeat of A is still taken; `events.closed` holds only B's session |
| `a refused send ends only its own session` | `wire.refuse = genA`; push to both: A closed, B received |
| `closing one peer keeps the other` | `closePeer(A)`: B's next push arrives on the same generation with the next sequence |
| `a computer that connects again gets a new session` | A disconnects and authenticates with a new client ephemeral on a new generation: new session id, sequence starts at 1; B's sequence goes on |

- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.MultiPeerIsolationTest" --tests "me.nagaev.veles.sharing.SessionHostPushTest"`. Expected: PASS. A failure is a defect: fix the cause in `MAIN`, with superpowers:systematic-debugging.
- [ ] **Step 3: Commit** `test(android): prove that two computers share no session state`

### Task 4 (tasks.md 2.1): The port answers a timeout to its caller only

**Files:** Modify `web-extension/src/connector/port.ts`. Test `test/connector/port.test.ts`, `test/connector/pairing-app.test.ts`.

- [ ] **Step 1: Change the tests.** In "timeout ambiguity": for a timed-out `send` the caller gets `timeout`, and `failures` has no `timeout` (`toHaveLength(0)`, `[]`, and `['protocol_violation']` after the second late answer). Add a table over `connect`, `disconnect`, `send` (no page failure) and `hello` (one page failure). Add: a `connect` whose `postMessage` throws still reports `internal`. In `pairing-app.test.ts` add: the connect of a pairing times out: the pairing panel shows its failure, the page has no `error`, and a connected phone keeps its actions.
- [ ] **Step 2: Run** `npx vitest run test/connector/port.test.ts test/connector/pairing-app.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**

```ts
/** The caller names the phone of these requests, so their timeout is not a failure of the page. */
const PEER_REQUESTS: ReadonlySet<PendingKind> = new Set(['connect', 'disconnect', 'send']);

// handleTimeout(entry): replaces only the last line; the guards and `timedOut.add` stay
const failure = this.settleFailed(entry, synthesizeTimeout(entry.kind));
if (failure !== null && !PEER_REQUESTS.has(entry.kind)) this.emitFailure(failure);

private failPending(entry: PendingEntry, failure: ConnectorFailure): void {
    const local = this.settleFailed(entry, failure);
    if (local !== null) this.emitFailure(local);
}

/** Answers the caller; null when the request is already settled. */
private settleFailed(entry: PendingEntry, failure: ConnectorFailure): ConnectorFailure | null {
    if (this.pending.get(entry.requestId) !== entry) return null;
    this.pending.delete(entry.requestId);
    this.port?.cancelRequest?.(entry.requestId);
    this.clearEntryTimer(entry);
    this.tombstones.add(entry.requestId);
    const local: ConnectorFailure = { ...failure, request_id: entry.requestId };
    entry.resolve({ ok: false, source: 'local', error: local });
    return local;
}
```

- [ ] **Step 4: Run** the two files. Then `npm test`: only tests that expect a page-wide timeout of a connect, disconnect or send may fail; they are changed in Tasks 5 and 6. List them in the commit body.
- [ ] **Step 5: Commit** together with Task 5, so that no commit has failing tests.

### Task 5 (tasks.md 2.2): Timeout and capacity on the phone's row

**Files:** Modify `src/connector/failure-scope.ts`, `phones.ts`, `page-text.ts`, `connector.ts`. Tests `test/connector/failure-scope.test.ts`, `phones.test.ts`, `page-text.test.ts`, `remembered-phones.test.ts`, `phone-search.test.ts`.

**Interfaces — Produces:**

```ts
export type FailureScope = 'address' | 'occupied' | 'bluetooth' | 'phone' | 'capacity' | 'bridge';
// phones.ts
export type PhoneFailureScope = 'address' | 'phone' | 'capacity' | 'link';
export interface PhoneFailure { scope: PhoneFailureScope; failure: FailureLike; inARow: number }
/** Whether the last failure of this phone is of this kind. */
failedAt(peerId: string, scope: PhoneFailureScope): boolean;
// page-text.ts
export interface PhoneFailureContext { scope: PhoneFailureScope; chosen: boolean; unfinished: boolean }
```

- [ ] **Step 1: Write the failing tests.**

| File | Case | Expected |
|---|---|---|
| failure-scope | `timeout` / `cap_exceeded` with the stages `connections`, `requests`, `cap_exceeded` | `phone` / `capacity`, for both targets |
| phones | text for `address` | `Pixel 8 did not answer. Check that it is near, that Bluetooth is on and that sharing is on in Veles. A phone connects to at most 8 devices at once.` |
| phones | text for another connect failure | `Could not connect to Pixel 8. Try again. A phone connects to at most 8 devices at once.` |
| phones | text for `capacity` | `There is no room for another connection. Disconnect a phone, then connect Pixel 8 again.` |
| phones | `fail` with `phone`, `phone`, `capacity`, `phone` | `inARow` is 1, 2, 2, 3 |
| remembered-phones | the first of two phones is connected, the automatic connect of the second times out | row note of the second, page `error` null, phase `ready`, `disconnect` and `refresh` of the first enabled; the cycle goes on |
| remembered-phones | "shows a bridge failure for the page" | uses the code `internal` instead of `timeout` |
| phone-search | three attempts fail with `cap_exceeded` | row note for capacity, no `start_scan`, `forgetHint` not called |
| phone-search | Connect on the row fails with `cap_exceeded` | row note, no search, page `error` null |

- [ ] **Step 2: Run** `npx vitest run test/connector/failure-scope.test.ts test/connector/phones.test.ts test/connector/remembered-phones.test.ts test/connector/phone-search.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `connectFailureScope`: `case 'timeout'` joins `authentication_failed` and `pull_failed`; `case 'cap_exceeded': return 'capacity';`. In `connector.ts`:

```ts
// noteOutcome
const { scope } = outcome;
if (scope === 'address' || scope === 'phone' || scope === 'capacity') { /* as today, with scope */ }
// onExhausted, after endCycle: a full limit is not solved by a search
if (this.phoneStates.failedAt(peerId, 'capacity')) return;
```

`runConnectPhone` and `runChoice` already return for a scope other than `address` and `phone`. `PhoneStates.fail` adds 1 to `inARow` only for `address` and `phone`. In `phoneFailureText` test `capacity` first, before the Bluetooth stages. Put the shared sentence in one constant `PHONE_LIMIT_HINT`.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`. Expected: only tests of the disconnect and send timeouts may still fail; when there are any, do Task 6 before the commit.
- [ ] **Step 5: Commit** `fix(web-extension): keep an unanswered or refused connect on its phone's row`

### Task 6 (tasks.md 2.3): A failed disconnect on the row, a dead send reconnects

**Files:** Modify `src/connector.ts`, `src/connector/phones.ts`, `src/connector/page-text.ts`. Tests `test/connector/connector-app.test.ts`, `phones.test.ts`, `test/delivery/connector-push.test.ts`.

**Interfaces — Produces:** `PhoneStates.linkEnded(peerId: string): void` (removes only a failure with the scope `link`).

- [ ] **Step 1: Write the failing tests.**

| Case | Expected |
|---|---|
| two phones connected; the disconnect of one times out | its row: `Pixel 8 did not confirm the disconnect. Disconnect it again.` and `disconnect.enabled`; page `error` null; the other row's actions enabled |
| the host answers the disconnect with `unknown_handle`, `fatal` | row not connected, no note, page `error` null, the other phone's Refresh works |
| a timed-out disconnect is tried again and works; or is answered with `unknown_handle`; or the link ends by itself (`lose`); or the port is lost after the timeout; or the host's `disconnected` answer comes after the timeout and closes the port | the note is gone |
| Bluetooth-off failure on the page, then a successful disconnect | the page-wide failure stays |
| disconnect of a link without a known phone fails | page-wide failure as today |
| `fail` with `link` | `inARow` unchanged |

And these, which guard the reconnect after a send without an answer. For each, two phones are connected and the `event_ack` to the first is in flight:

| Host sequence | Expected |
|---|---|
| correlated `send_failed` with the stage `link_lost`, then an unsolicited `disconnected` | the page posts no `disconnect`; the row is `reconnecting`; after 1 s a `connect` is posted; page `error` null; a push of the other phone is listed and acknowledged |
| 30 s pass (local timeout), then the host's correlated `timeout`, then `disconnected` | the same |
| 30 s pass and nothing more comes | the row says "Connected without codes. Disconnect and connect again to get codes." with `disconnect.enabled`; page `error` null; the other phone works |

- [ ] **Step 2: Run** the three files. Expected: FAIL for the disconnect cases. The send cases pass after Task 4; before it, the last two showed a page-wide failure.
- [ ] **Step 3: Implement.** Split the failure part out of `runDisconnect`:

```ts
/** A link that is gone is what the user wanted; a closed port has shown its own failure. */
private disconnectFailed(handle: string, peerId: string | undefined, failure: FailureLike): void {
    if (!this.controller.snapshot().connections.some((c) => c.handle === handle)) {
        this.userDisconnectHandles.delete(handle);
        this.connectionPeerTargets.delete(handle);
        return;
    }
    if (peerId === undefined) this.applyFailure(failure);
    else this.phoneStates.fail(peerId, 'link', failure);
}
```

`runDisconnect` renders after it. On success it deletes the target and renders; it no longer touches `failure` and `phase`. In `handleChange`, the loop over `connectionPeerTargets` calls `this.phoneStates.linkEnded(peer.peerId)` for a handle that left, before it deletes the target; this covers every link that ends while the port is open. When the port ends, `ConnectorApp.handleClose` has cleared the targets before, so `PhoneStates.forgetPort()`, which it already calls, also deletes every failure with the scope `link`. `phoneFailureText` for the scope `link` gives the "did not confirm" text. Add nothing for a send: do not post a disconnect for an `ambiguous` link, because `recoverLost` reconnects only a link that leaves with the status `connected` or `ambiguous`.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `python3 -I verify/complexity/cli.py show web-extension/src/connector.ts` (from the root). Expected: PASS, no function got worse.
- [ ] **Step 5: Commit** `fix(web-extension): keep a failed disconnect on its phone's row`

### Task 7 (tasks.md 2.4): Two phones on the real page

**Files:** Create `web-extension/test/connector/multi-phone.test.ts`; add it to the `test` script of `package.json`. Use `idle({ extraPhones: 1 })`, `open(fixture, { second: true })`, `push`, `takeAck`, `lose` and `phones` of `test/delivery/connector-fixture.ts`.

- [ ] **Step 1: Write the tests.**

| Test | Assertion |
|---|---|
| a code of each phone at the same time | two cards, each under its phone; one `event_ack` on each handle, each with the event of that phone |
| equal event numbers and equal codes from both phones | two entries, one for each phone |
| two phones with one label (build the test's `trust` with `addPeer(phone, { label })`, or add an option `extraLabels` to `createAppFixture` in `session-harness.ts`) | both cards and rows show the fingerprint, and each card the right one |
| a record of phone A arrives on the handle of phone B | only B's session ends; A's next push is listed |
| the opening pull of A is never answered | B connects, pulls and pushes meanwhile; after A's deadline only A's row changes |
| A is lost and reconnects on a new handle | a late record on A's old handle changes nothing; B's record numbers go on |
| A is removed | A's cards are gone, B's cards stay; B's next push is acknowledged |
| A's send queue is full because no send is answered | a send for B is posted and answered |
| the connect of A times out while B pushes | B's push is listed; A's note shows |

- [ ] **Step 2: Run** `npx vitest run test/connector/multi-phone.test.ts`. Expected: PASS; prove for each that it can fail, as in Task 3. A real failure is a defect to fix in `src/`.
- [ ] **Step 3: Commit** `test(web-extension): prove that two phones share no connector state`

### Task 8 (tasks.md 3.1): Trace and occupied slots in debug builds

**Files:** Create `DEBUG/debugprobe/MultiPeerDebugReceiver.kt`, `TESTDEBUG/debugprobe/PeerTraceCommandsTest.kt`. Modify `MAIN/sharing/SyntheticTransportFixture.kt`, `MAIN/sharing/GattTransport.kt`, `MAIN/sharing/SharingGattServer.kt`, `android/app/src/debug/AndroidManifest.xml`; test `TEST/sharing/SharingGattServerTest.kt`.

**Interfaces — Produces:**

```kotlin
// SyntheticTransportFixture
/** Slots that count as taken, so that a real link can be the refused one. Read only behind `BuildConfig.DEBUG`. */
@Volatile var occupiedSlots: Int = 0
// GattTransport
@Synchronized fun connect(id: String, occupied: Int = 0): Boolean // refuses when peers.size + occupied >= 8
// MultiPeerDebugReceiver.kt
internal class PeerTraceCommands(private val folder: File, private val result: (String) -> Unit) {
    fun start(run: String?)       // "trace started run=<run>" | "trace refused"
    fun save()                    // "trace saved run=<run> peers=<n> truncated=<bool>" | "trace refused"
    fun occupy(slots: String?)    // "slots occupied=<n>" | "slots refused"
}
```

- [ ] **Step 1: Write the failing tests.** Commands: a valid run sets `SyntheticTransportFixture.telemetry` with that id; `../x`, empty, 41 characters and null are refused and set nothing; `save` writes `<folder>/<run>.json`, whose JSON has `run_id`, `transport_events`, `telemetry_peers`, `telemetry_truncated`, and sets `telemetry` to null; `save` without a start is refused; `occupy` takes `0`..`8` and refuses `9`, `-1`, `x`. An `@After` resets both fixture fields. Server: `occupiedSlots = 7`: the first client is admitted, the second refused with `refusals == [true]`, and the first still exchanges records.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests "*PeerTraceCommandsTest" --tests "*SharingGattServerTest"`. Expected: FAIL.
- [ ] **Step 3: Implement.** `admitLink`: `val occupied = if (BuildConfig.DEBUG) SyntheticTransportFixture.occupiedSlots else 0`, then `transport.connect(id, occupied)`. `save` takes the snapshot, sets `telemetry = null`, and writes `TransportTelemetryJson.finalOutput(run, "saved", null, JSONArray(), JSONArray(), JSONArray(), snapshot)` with `"server_closed"` set to `false`, since the server runs on. The receiver copies the form of `DeliveryDebugReceiver` (`goAsync`, `setResultData`, log line under `PROBE_TAG`, folder `File(context.filesDir, "peer-trace")`). Its three actions start with `me.nagaev.veles.debug.`, which `releaseHookForbidden` already names, as it names the package `debugprobe`. In the manifest: `exported="true"`, `permission="android.permission.DUMP"`.
- [ ] **Step 4: Run** the tests, then `./gradlew detekt lintDebug :app:assembleRelease :app:releaseHookGuard`. Expected: PASS. Prove the guard once: search the release APK's DEX for `PeerTraceCommands` and `occupiedSlots` (expected: no hit).
- [ ] **Step 5: Commit** `test(android): trace protected records and occupy slots in debug builds`

### Task 9 (tasks.md 3.2): Trace of the connector page in development builds

**Files:** Create `web-extension/src/debug/record-trace.ts`, `test/debug/record-trace.test.ts` (into the `test` script). Modify `src/debug/probe.ts`, `src/connector.ts` (the guarded block only), `test/debug-probe.test.ts`, `test/bundle.test.ts`.

**Interfaces — Produces:**

```ts
export interface TraceEntry { at: number; direction: 'in' | 'out'; handle: string; bytes: number; sha256: string }
export interface Trace { marker: 'veles-debug-trace'; entries: TraceEntry[]; truncated: boolean; phones: Record<string, string> }
export interface TracedController {
    onRecord(listener: (record: { connectionHandle: string; bytes: Uint8Array }) => void): () => void;
    send(handle: string, record: Uint8Array): Promise<unknown>;
}
export const TRACE_MAX = 4096;
export class RecordTrace {
    constructor(controller: TracedController, digest: (bytes: Uint8Array) => Promise<string>, wall: () => number);
    start(): void;          // clears and records from now on
    read(phones: Record<string, string>): Promise<Trace>; // waits for running digests
    dispose(): void;        // gives `send` back
}
```

Take the exact record type of `RecordListener` in `src/connector/controller.ts`. `VelesDebug` gets `startTrace(): void` and `trace(): Promise<Trace>`; `DevelopmentProbe.install(app, sessions, controller)` gets the controller. `phones` maps each handle to the label of its phone; the probe collects it from `authenticatedSessions()` and `app.peerSummaries()` at each entry, so a closed handle keeps its name.

- [ ] **Step 1: Write the failing tests.** Nothing is recorded before `start`; one record in and one out give two entries with size, direction, handle and the right SHA-256, also when the caller erases its bytes directly after the call; entry 4097 is dropped and sets `truncated`; `send` returns the controller's own result and is called once; after `dispose` `controller.send` is the first function again; the JSON of a trace holds no installation id and no record bytes. In `bundle.test.ts` add `veles-debug-trace` to `FORBIDDEN`.
- [ ] **Step 2: Run** `npx vitest run test/debug/record-trace.test.ts test/debug-probe.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Copy the bytes before the first `await`. Put the entry into the list at once and fill in the digest later, so the order stays. The digest is `crypto.subtle.digest('SHA-256', …)`.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run test:bundle`. Expected: PASS.
- [ ] **Step 5: Commit** `test(web-extension): trace record hashes in development builds`

### Task 10 (tasks.md 3.3): Compare the traces of both ends

**Files:** Create `docs/checks/multi_peer_evidence.py`, `docs/checks/test_multi_peer_evidence.py`.

**Interfaces:** `python3 -I docs/checks/multi_peer_evidence.py <case.json>` prints one JSON verdict and exits 0 for `pass`, 1 for `fail`, 2 for unusable input. The paths in a case file are relative to it.

```json
{
  "case": "a1-two-computers", "clock": "phone",
  "phones": [{ "name": "phone-1", "label": "NE2215", "files": ["phone-1.json"] }],
  "pages": [{ "name": "windows", "file": "windows.json" }, { "name": "macos", "file": "macos.json" }],
  "links": 2, "min_overlap_ms": 60000,
  "fault": { "page": "macos", "phone": "phone-1", "from_ms": 0, "to_ms": 0 }
}
```

`fault` is optional. `clock` is `phone` (one phone; `elapsed_ms`) or `page` (one page; `at`), and the fault window is on that clock. A **link** is a phone peer (`phone`, `peer`) joined with one page; several handles of one page may belong to it, because a reconnect makes a new handle. A phone has several files when its app was killed. `label` is the phone's name on the page; it is compared with `phones[handle]` of the page trace. Links of one phone and one page count as one pair for `links` and the overlap, because a computer may come back with another Bluetooth address. The overlap is the earliest last record minus the latest first record over all pairs. Twins: page `in` = phone `reply_queue` with the label `accepted`; page `out` = phone `record_complete`. The verdict lists for each link the records in both directions, the non-zero codes of `notify_api` and `notify_callback`, `pending_unresolved` and `pending_dropped`, and for the case the overlap, the unmatched records of the disturbed link and `violations`. The codes are listed, not judged.

- [ ] **Step 1: Write the failing tests** with small traces built in the test: a good pair for each clock; and one failing test for each: truncated phone trace, dropped phone peers, truncated page trace, page record without a twin, wrong size or direction of a twin, one hash at two phone peers, one hash on two handles, a handle with records of two peers, a handle with the label of the other phone, a peer used by two pages, fewer links than `links`, overlap one millisecond too short, an accepted phone record without a twin on a healthy link, a healthy link without an `in` or without an `out` record in the window, a healthy link with `disconnected` in the window. A record without a twin on the disturbed link, on either side, passes and is counted; a crossing there fails. A handle with no twin at all passes only when its label is the disturbed phone's. A handle with twins and without a label, as after a refused authentication, passes only on the disturbed link and is listed; on a healthy link it fails. Two phones that see one computer under the same address prefix count as two peers, because the key includes the phone. Two successive peers of one page on one phone count as one pair. A non-zero API code and a dropped callback appear in the verdict of a passing case. A missing file or key exits 2.
- [ ] **Step 2: Run** `python3 -m unittest discover -s docs/checks -p 'test_multi_peer_evidence.py' -v`. Expected: FAIL.
- [ ] **Step 3: Implement** with small functions (`load`, `twins`, `links`, `overlap`, `fault_window`, `verdict`), standard library only, Python 3.8.
- [ ] **Step 4: Run** all tests of `docs/checks`, `python3 docs/checks/check_offline.py --root .` and the complexity check. Expected: PASS.
- [ ] **Step 5: Commit** `test(docs): compare the record traces of several peers`

### Task 11 (tasks.md 4.1): Documentation

**Files:** Create `docs/otp-19-multi-peer.md`. Modify `docs/otp-07-connector.md`, `docs/android.md`, `docs/otp-11-debug-controls.md`.

- [ ] **Step 1: Write `docs/otp-19-multi-peer.md`** with the sections: Supported topologies; What is separate for each peer; Limits (8 devices at one phone and what each side shows; 32 connections, 2 scans and 64 requests at the bridge; 256 waiting sends on the page for all phones; output overflow of the bridge ends all links of that computer; a late answer after a timeout closes the port; a foreign Bluetooth device takes a slot for up to 5 seconds); Several Chrome profiles (design D6); Runbook (commands of Tasks 13 to 15, trace and evaluator); Evidence (what a verdict proves and what it does not, with the occupied slots).
- [ ] **Step 2:** `docs/otp-07-connector.md` gets a pointer and the rule which failures are page-wide. `docs/android.md` names the refusal text. `docs/otp-11-debug-controls.md` lists the three new commands.
- [ ] **Step 3: Run** `python3 docs/checks/check_site.py --root .` and `python3 docs/checks/check_agent_files.py --root .`. Expected: no finding.
- [ ] **Step 4: Commit** `docs(docs): describe the use of several phones and computers`

### Task 12 (tasks.md 4.2): Checks and review before the runs

- [ ] **Step 1: Run** `node .agents/harness/verify-gate/cli.mjs run turn-end`, `./gradlew sessionLoopbackCheck`; from `android/` `./gradlew testDebugUnitTest detekt lintDebug :app:assembleRelease :app:releaseHookGuard`; from `web-extension/` the commands of Task 9, Step 4. Expected: all pass. Never weaken a check.
- [ ] **Step 2: Review** the whole branch with superpowers:requesting-code-review, with the reviewer that the apply instruction names. Fix the findings and repeat Step 1. The commit after this step is the **commit under test**; note it. A later change under `android/app/src/main`, `web-extension/src` or `native-bridge` needs a new build and repeats the affected cases.

### Task 13 (tasks.md 5.1): Topology A, one phone with Windows and macOS

Load the `homepc` skill first. Never run `adb kill-server`, `adb start-server`, `adb -a` or `adb tcpip`. Never write a pairing code, installation id, address or key into a file.

- [ ] **Step 1: Build and install.** Extension: `npm run build` (development channel) from the commit under test, copied to both computers. Host: Windows as `docs/otp-12-gate-b-runbook.md` says; macOS with `native-bridge/host/scripts/macos-test-bundle.sh`. Phones: the fixture package `me.nagaev.veles.otp23`, built and installed as Task 10, Step 1, of `openspec/changes/archive/2026-12-23-otp-13-memory-buffer-delivery-policies/plan.md` says, with the certificate comparison before `adb install -r`. On a mismatch stop and ask the owner. Note the settings that Step 2 of that task names, to restore them.
- [ ] **Step 2: Record the environment** in `manifest.json`: commit, SHA-256 of the APK, the extension folder, both hosts and the evaluator; package, version and signing certificates; extension ids; phone model and build; Windows, macOS and Chrome versions; Bluetooth adapter; the profile kind (dedicated test profile, no account name).
- [ ] **Step 3: Pair** the NE2215 with both computers through the production pairing, and check on the phone that two computers are listed.
- [ ] **Step 4: Run the cases, each twice (`run-1`, `run-2`).** For each: `PEER_TRACE_START` on the phone, `velesDebug.startTrace()` on both pages, then connect both, so that the handshakes are in the traces; act; choose Disconnect on every page that is still connected and wait until its row says "Not connected"; `PEER_TRACE_SAVE`; save `velesDebug.trace()`; write the case file; run the evaluator. An action log holds UTC time, action and result. Codes are new synthetic six-digit numbers posted with `cmd notification post`.

| Case | Actions | Expected |
|---|---|---|
| `a1-two-computers` | both connected for 5 minutes; Refresh on each page alternately, five times; five codes; one page in the background | both pages show each code under the phone's name; evaluator `pass` with an overlap of at least 4 minutes |
| `a2-automatic-copy` | automatic copy on at one computer, its tab in the background, one code | the clipboard of that computer has it, the other's is unchanged |
| `a3-slow` | stop one host process for 40 s (`kill -STOP`, then `-CONT`; on Windows a debugger break in the page), two codes meanwhile | the other page shows both at once; only the slow session may end |
| `a4-failed` | Bluetooth of one computer off, one code, on again | the other receives; the first reconnects and its pull shows the code |
| `a5-orderly` | Disconnect on one page, one code, Connect | the other receives; no reconnect before Connect |
| `a6-abrupt` | `kill -9` of one host, one code | the other receives; the first recovers its host and phone |
| `a7-ninth` | both links closed; `OCCUPY_SLOTS 7`; Windows connects; then the Mac connects three times; `OCCUPY_SLOTS 0`; the Mac connects | the phone shows the refusal text, the Windows link keeps receiving codes, the Mac's row names the limit; after the reset the Mac connects; also with the roles changed in `run-2` |
| `a8-revoked` | remove one computer on the phone, then one code | the removed one receives nothing and cannot connect; the other receives on the same connection |

For `a3` to `a6` and `a8` the case file has the `fault` window. For `a7` the refused link has no record, so `links` is 1 until the reset; run the evaluator on the trace of the refusal, and keep a screenshot of the phone's text and the host's failure stage. After `a8` pair again before the next run.
- [ ] **Step 5: A failure** is kept in its folder as `run-<n>-failed` with the reason. A defect is fixed with a failing test first; then back to Task 12. A failed setup is kept too, marked as setup.

### Task 14 (tasks.md 5.2): Topology B, one computer with two phones

- [ ] **Step 1: Pair** both phones with the Windows page, and separately with the macOS page. Close the page of the other computer during a run.
- [ ] **Step 2: Run the cases twice on Windows and twice on macOS.** Trace both phones and the page as in Task 13, Step 4, with the disconnect before the saves; the clock is `page`. Only the phone that `b6` kills saves early.

| Case | Actions | Expected |
|---|---|---|
| `b1-two-phones` | both connected for 5 minutes; Refresh on each row alternately, five times; five codes on each phone, two of them within one second; the tab in the background for part of it | each code under the phone that got it; evaluator `pass`, overlap at least 4 minutes |
| `b2-automatic-copy` | automatic copy on, tab in the background, one code on each phone | each is copied in its turn, and the section names the right phone |
| `b3-slow` | `run-as me.nagaev.veles.otp23 kill -STOP <pid>` on one phone for 40 s, a code on the other, Refresh and Disconnect on the stopped one | the other phone's code shows at once and its buttons stay enabled; the notes are on the stopped phone's row only |
| `b4-failed` | Bluetooth of one phone off (`adb shell svc bluetooth disable`), a code on the other, on again and sharing started | the other is unchanged; the first reconnects |
| `b5-orderly` | Stop sharing on one phone; a code on the other; start again | as `b4` |
| `b6-abrupt` | `PEER_TRACE_SAVE` on one phone and directly after it `run-as … kill -9 <pid>`; a code on the other; `PEER_TRACE_START` with a second run id when the app is back, and its file as the phone's second one | the other is unchanged; the first reconnects when its service is back |
| `b7-revoked` | Remove one phone on the page; a code on the other | the removed row and its codes are gone, the other receives on the same connection |

- [ ] **Step 3: A failure:** as Task 13, Step 5.

### Task 15 (tasks.md 5.3): Two Chrome profiles on Windows

- [ ] **Step 1:** Load the same extension in a second dedicated test profile, pair it with the NE2215, and connect in the first profile, then in the second. Note what each page and the phone show, post one code, disconnect one profile and post another. Repeat once.
- [ ] **Step 2:** Correct "Several Chrome profiles" in `docs/otp-19-multi-peer.md` to what was seen. A code that shows in a profile without an own authenticated session is a defect; a disturbed connection is not. Commit `docs(docs): record how two Chrome profiles behave`.

### Task 16 (tasks.md 5.4): Evidence and adjudication

- [ ] **Step 1: Store** under `docs/evidence/otp19-multi-peer/<commit>/`: `manifest.json`, one folder for each case and run with the traces, the case file, the verdict, the action log and screenshots that show synthetic codes only. Remove Bluetooth addresses, installation ids and account names, and say in the manifest what was removed. Write `SHA256SUMS` over all files last.
- [ ] **Step 2: Adjudicate.** An agent that ran no case (the reviewer that the apply instruction names) gets the folder, `design.md`, the issue's acceptance list and the evaluator. It checks `SHA256SUMS`, runs the evaluator again and writes `adjudication.md`: a verdict for each case, the classification of each failed attempt, and what stays unproven. Add its hash to a second line block of `SHA256SUMS`.
- [ ] **Step 3: Defects** that do not fit this change become issues as `docs/project-board.md` says; name the Gate C task (#102) in the issue and in the pull request. Write no board field.
- [ ] **Step 4: Restore** the noted phone settings, set `OCCUPY_SLOTS 0`, stop sharing, remove the `files/peer-trace` files of the fixture package with `run-as`, close the test Chrome profiles, and end both `homepc` sessions.
- [ ] **Step 5: Run** `node .agents/harness/verify-gate/cli.mjs run turn-end` and commit `docs(docs): add the physical evidence for several phones and computers`.

When a device is away, ask the owner as the `task-run` skill's Park says; never report a case as run that was not.

## After the archive step

On the same branch, before the pull request is ready:

- create `docs/dev/specs/multi-peer-isolation.mdx` in the form of `docs/dev/specs/otp-protected-push.mdx`, titled "Several phones and computers";
- add it to `docs.json` in the group "OTP delivery", before `docs/dev/specs/chrome-connector-page`;
- fill the `Purpose` of the main spec from the capability line in `proposal.md`;
- `git add` the files, run `python3 docs/checks/check_site.py --root .` (expected: no finding), and commit `docs(docs): publish the multi-peer capability page`.
