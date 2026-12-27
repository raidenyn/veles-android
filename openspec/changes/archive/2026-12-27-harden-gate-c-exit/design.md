## Context

The audits compared the code at `d688846` with section OTP-20, issue #102 and `protocol/v1/limits.json`. What already holds is not listed; `brainstorm.md` has the assumptions, constraints and the owner's answers. Android paths below are under `android/app/src/main/java/me/nagaev/veles/`.

## Goals / Non-Goals

**Goals:** close the audited gaps, make the bounds and campaigns part of the normal checks, run the physical cases, and give the release owner one matrix to accept or reject.

**Non-Goals:** new product features, protocol changes, coverage-guided fuzzing, installer or signed-release acceptance (Gate D), Gate B's matrix, reboots, restarting sharing by itself.

## Decisions

### D1 Key erasure within 1 second

One constant per endpoint, on the extension too, is the contract's 1,000 ms (`disconnect_cleanup_max_seconds`). The forced erasure starts at 800 ms, so that it is done in time.

**Phone, session host.** `onDisconnected` stays as it is: the generation ends at once, the running step may finish, waiting records are erased unread, and the teardown is the next step. New: it starts a watchdog in the session scope, `withTimeoutOrNull(800) { live.endedSignal.await() }`. On a timeout it calls `eraseKeysNow(live)`, which takes no mutex and does not suspend:

- `live.engine?.teardown()`. A running operation then sees `CLOSED` and its records are discarded.
- `live.pairing?.eraseNow()`, new in `PairingConnection`.

The ordered teardown still runs later and stays idempotent. No step is cancelled.

`shutdown()` uses the same 800 ms for the ordered teardown in place of 2 s. For what remains it calls `eraseKeysNow` and then the part of `teardownLocked` that needs no pairing mutex, which is split out: erase the owned records, settle the waiting callers and the removal (`KEPT_NO_RESPONSE`, as today), complete `endedSignal`. So `shutdown()` cannot wait without a limit.

**Phone, removal result.** Today a deletion that ends after the disconnect still reports `REMOVED`. To keep this when the engine was closed meanwhile, `PhoneSessionEngine.deliver` returns only `Terminated` with the handler's terminal stage when the handler succeeded and asked to close. `settleTerminalFrom` then settles it. The replies are dropped. `deliver` is at the complexity limit, so this goes into a helper.

**Phone, pairing machine.** `eraseNow()` runs under one new lock, `keyGuard`, that is held only for work that does not suspend. It sets `erased`, closes the `PairingExecution`, erases the `EnrollmentSession` and gives the shared operation slot back, so a hung pairing does not block the next one. `holdsOperation` is tested and cleared under `keyGuard` here and in `eraseExecution()`, so the slot is given back once. It leaves `boundPeerIdHex` for the ordered teardown, because a revocation finds the connection by it. Rules for the rest of the machine:

- `openEnrollment` reads `trust.identity()` first. Then `finish()`, the key derivation and the assignment to `enrollment` happen in one `keyGuard` section without a suspension, so keys are never held only by a suspended step. `EnrollmentSession.create` gets the identity as a parameter and stops being `suspend`.
- `startExecution`, the operation slot and that section check `erased` first, and refuse.
- `PairingExecution` and `EnrollmentSession` guard each use and the erasure with their own lock and refuse after it (`IllegalStateException`, `EnrollmentReject`). Nothing is computed with zeroed keys, which an attacker could also compute.
- A refusal because of the erasure is a link loss, never a wrong proof: no trust record is deleted. A pending record that was just written stays for recovery and shows no fingerprint.
- The session id for the proof registry is read once, before the store call.

In a reconnect, `PhoneSessionEngine.onClientHello` stores the ephemeral key pair in its field before it signs, so that a teardown drops it too.

`RecoveryKeys` gets the same lock and refusal, and `SessionActivation` asks it for the MAC in place of reading the key arrays. Without this, a teardown between opening an activation record and checking it looks like a wrong proof and deletes a valid incomplete record.

**Extension, pairing link.** Sessions already erase at once. `PairingLink` gets one private helper, `eraseInTime()`. It starts a timer of 800 ms with the injected timer functions and then calls the new synchronous `ClientMachine.eraseNow()`; when the ordered end comes first, the timer is cleared. It does not look at `stopped`, `disposed` or the connector's reference to the link. It starts in `terminate()`, `cancel()`, `dispose()` and the link's own close handler when the link is not draining, so that a loss after a cancel, or without a running pairing panel, is covered too. A second start changes nothing.

`eraseNow()` sets an `ended` flag and erases the live material. Rules for the machine:

- `#assertNotCancelled` and the `catch` in `#onFrame` also test the flag, so an ended machine sends no frame, a reject included.
- `#onConfirmA` keeps the derived keys in locals, checks once after the last `await`, and then assigns them together. On a refusal it wipes the locals.
- `#pendingPeerId` stays, so that a cancel can still delete its pending record. `#boundPeerId` stays until the ordered end, so that a revocation still finds the link and waits for it.
- The session id for the proof registry is read once, before the store call.
- When the store confirms the activation after the erasure, the record is active. The machine then ends as `active` without an acknowledgement frame, as an acknowledgement that was lost, and the page reports the pairing as done.

`terminate()` still resolves only after the running step, because a revocation waits for it. So a trust store that hangs in the extension also delays a new pairing there; that store is needed for the pairing anyway.

Tests use the virtual clock of `runTest` and Vitest's injected timers: a step that hangs in each store call (identity, add pending, confirm, delete), the time of the erasure, the refusal after it, the kept record, the removal result with more than 1 s before the deletion ends, and the shutdown.

Alternative: erase at once on every link loss. Rejected: it makes the rare overlap with a running step the normal case, for no gain that the contract asks for.

### D2 The local notification always wins (phone)

`UserNotifierOtpMessageHandler` wraps the settings read and the copy: a failure, except cancellation, counts as "not copied" and the notification is posted. The notification id and content stay as they are.

A new `OtpNotificationGate.canPost()` is true when notifications of the app are enabled and the OTP channel is not blocked. `NotificationListener` cancels the source notification only for an `ACCEPTED` result with `canPost()` true. The handling result itself does not change, so the coordinator and the Test screen see what they saw.

### D3 A sharing failure ends sharing only (phone)

The session scope of `SharingService` gets a `CoroutineExceptionHandler` that posts `fail(Failed)` to the main thread. It does nothing when that scope is no longer the current one, so an old failure cannot overwrite a stopped or restarted service. It also catches a missing native library, which is an `Error`. `SharingGattServer.guarded` catches `RuntimeException` instead of `IllegalStateException`; `SecurityException` keeps its own state. Neither logs the exception's message.

### D4 Backup and logs

`backup_rules.xml` and both sections of `data_extraction_rules.xml` exclude the shared preferences `test_input_preferences.xml`, `veles_log_config.xml` and `sharing.xml`. The trust database already lives in the no-backup folder. A JVM test parses the merged resources and compares the three lists; a second test finds every place in the main source that opens preferences, a DataStore or a database, resolves string resources, and fails on a name that it cannot resolve or that is in neither the excluded nor the approved list.

`HandlerChainReloader` logs through `VelesLog`, without the exception's message and without the user's config names. `android/scripts/check-raw-log.sh` also refuses `java.util.logging`, `println(`, `printStackTrace(` and `System.out|err` in the main and debug sources.

The extension gets the ESLint rule `no-console` for `src/`; the two fixed messages in `popup.ts` and `options.ts` go away. The existing loopback tests of pull, push and pairing also assert that no `console` method was called.

### D5 Late answers of the bridge (extension)

`DEFAULT_REQUEST_TIMEOUT_MS` in `connector/port.ts` becomes `BRIDGE_REQUEST_TIMEOUT_MS + BRIDGE_ANSWER_GRACE_MS`, with a grace of 5,000 ms. The bridge starts its 30 s when it receives the request and answers exactly once, so its answer normally comes first and is a normal answer: a success is used, an error is shown.

The page's timer is now only for a bridge that does not answer at all. After it, `isLateTimeout` takes one late error as today, and a late success is still a protocol violation. The contract's 30 s describes the bridge and does not change.

Alternative: accept a late `connected` and release its link. Rejected: it adds a state to the port for an answer that then breaks the bridge's own bound.

### D6 Pairing queue and reset text (extension)

`PairingLink.receive` uses `SerialQueue` with `SESSION_QUEUE_LIMIT` (16), as sessions do. The limit includes the running message, so the 17th unfinished one ends this pairing as a link loss and leaves other phones alone. `terminate()` waits with `drained()`, which a full queue does not refuse.

`resetPanel` says: "The pairing data of this computer cannot be read. Reload this page first. If this message stays, reset the pairing data." The store-failure rules stay as they are.

### D6a Which refused messages delete an incomplete record

`protocol/v1/states.json` deletes an incomplete record in three cases: an activation proof does not verify, an authenticated record on the pairing connection has a type that pairing does not allow (both in `durable_phone_record` and `durable_client_record`), and the phone gets an `app_error` on the pairing connection (`erase_pending_record` in `phone_pairing`). The code follows it only in part. It now does so in all of these places:

| Place | Incomplete states | Today | New |
|---|---|---|---|
| Phone, pairing connection, type not allowed | `pending`, `committed_waiting_ack` | record kept | deleted |
| Phone, wrong commit or ack proof, both connections | the same | deleted | no change |
| Phone, pairing connection, `app_error` | `pending`, `committed_waiting_ack` | kept | deleted |
| Extension, pairing connection, wrong prepare proof | `pending` | deleted | no change |
| Extension, pairing connection, wrong `activation_complete` proof | `pending` | kept | deleted |
| Extension, pairing connection, `app_error` with `enrollment_rejected` | `pending` | deleted | no change |
| Extension, pairing connection, type not allowed | `pending` | kept | deleted |
| Extension, recovery session, wrong prepare or complete proof | `pending`, `active_activation_pending` | only `pending` deleted | both deleted |

"Not allowed" means a known type, valid for its direction, outside the list of OTP2-CRY-020a, such as a push event to the extension or a pull request to the phone. A commit or ack that reaches the extension is on that list: it ends the pairing and keeps the record. The shared record codec refuses unknown types, wrong directions and wrong body lengths before the pairing code sees them; the codec does not change, and such a record counts as one that does not open.

Everything else keeps the record for the recovery: a record that does not open, another `app_error` at the extension, a wrong sequence, a lost link, a timeout, an erasure, a failure of the MAC function or of the store. A fully `active` record is never touched. Only the authenticated peer itself can cause a deletion, because the record must open first.

On the phone `EnrollmentSession.open` reports a type that is not allowed with its own exception, after the record was authenticated. The machine then deletes by the rule of `eraseIncompleteFailure`. The extension deletes a `pending` record with `revokePending`, which leaves a record alone that a recovery made active; `ActivationEngine.#eraseIncomplete` checks for the two incomplete states. Tests that expect the old result in these cases change.

### D7 Limits

Each component has one table of names and values, and the enforcing code uses the same constants:

- phone: `GattTransport` gets named constants; the test reads them and those of the record, frame, pairing, push, buffer, trust and session code.
- extension: the enforcing files import from `connector/limits.ts` or export the constant that they use. No enforcing literal repeats a limit.
- host: the reassembly constants in `fragment.rs` become public and join the test in `tests/core.rs`.

The result at the boundary depends on the kind: a maximum is accepted at the limit and refused above it; a minimum is accepted at the limit and refused below it; a timeout or window still holds 1 ms before and has ended at the value; a minimum interval refuses 1 ms before and allows at the value; the OTP lifetime ends as `otp-delivery-buffer` says, with the event there at 599,000 ms and gone at 599,001 ms; the cleanup limit is met when the work is done before it; a buffer that evicts drops the oldest entry.

One test per component splits all names in `limits.json` into "enforced here" with the constant, and "not enforced here" with the owner. A name in neither list fails, so a new limit cannot be forgotten. The extension lists the discovery rate and the per-scan cap as the host's.

Missing boundary tests are added: phone global reassembly and queues filled exactly by eight peers (the global values equal eight times the per-phone ones, so they cannot be passed alone; the test says so), 4,999 ms and 5,000 ms partial age, transaction number wrap, a first frame of 4,096 bytes; extension record ciphertext 4,057 and 4,058, first frame 4,096 and 4,097, idle at 179,999 ms, output queue 128 and 129 items and its byte limit; host the 65th device in one second and the 1,025th of a scan.

### D8 Campaigns

A campaign is a unit test with a fixed seed and a fixed count. On a failure it prints the seed, the run number and the input as hex. Inputs are made by us, so this shows no user data. Each mixes random bytes with changed valid messages: flipped bits, cut, extended, repeated, reordered, and changed length and counter fields.

| Component | Targets | Must hold |
|---|---|---|
| Phone | fragment receiver; first-message, record, pairing and event decoders; `PhoneSessionEngine` and `PhonePairingMachine` with a valid peer whose messages are changed; JNI entry | only the documented reject; limits never exceeded; a refused message creates, activates or changes no trust record, except the deletions of D6a; after a terminal error the keys are erased and nothing is processed |
| Extension | bridge messages; first messages, records, pairing frames, event bodies, stored trust, history and address data; `ReconnectEngine` and the pairing client; WASM entry | the same |
| Host | the three existing targets through the seeded driver | no finding |
| Crypto core | the command entry with live handles and changed valid exchanges; context and point decoding | one error byte or a valid answer; never a key for a changed exchange; no panic |

The counts keep each campaign under 10 s in CI. `VELES_CAMPAIGN_RUNS` multiplies them, and the test timeouts with them, for the long run that the matrix cites. The Kotlin and TypeScript generators are small files in the test sources, without a dependency.

The Linux test job of the host runs the driver with `--execs` through a new `bridgeHostFuzzSmoke` Gradle task.

The rows of `encoding.json` run through the product decoders on the phone and in the extension, by layout. A layout that a side never decodes is listed with the reason. The three `deferred` scenarios in `otp-09-scenarios.json` become `delivery` entries that name the Kotlin and TypeScript test; both conformance tests check that the named test exists.

### D9 Crypto core memory

`Pairing::exchange` reserves the whole transcript before it writes the first part, so the buffer with the shared secret never moves. `scalar()` wipes its copy of the input. A test checks that the capacity did not change.

### D10 Harness follow-ups

- Provenance: `evaluator_provenance` accepts a revision only when the evaluator files are tracked in that checkout; otherwise revision and dirty flag are null.
- Hash guard: `evaluator-hashes.json` beside the evaluator holds the recorded hash, today's hash and the reason for a difference, per file. The test compares today's files with it and the recorded ones with the committed re-evaluations.
- Two-central analysis: refuses a capture that is not clean, final and complete, any unsuccessful code, a missing callback and a run without a disconnect, each with its own message. The committed capture still gives the recorded numbers.
- Fake launcher: the tests count that the wrapper was used.

`check-tooling.yml` runs exactly these test modules, and `.github/components.json` lists `native-bridge/feasibility/scripts/` as a CI path of `tooling`, so that a change of a script alone runs them. The rest of the folder stays outside CI, since `test_matrix.py` checks old CI text and fails today.

### D11 Gate C matrix

`docs/gate-c/matrix.json` holds `decision` (`OPEN`, `ACCEPTED`, `REJECTED`), `decision_reference` and `rows`. A row has `id`, `area`, `platform`, `case`, `claim`, `status`, `not_shown` and evidence.

| Status | Needs |
|---|---|
| `NOT RUN` | a reason |
| `FAIL`, `PASS` | commit under test, evidence paths, identities (app, extension, host, OS, Chrome, adapter), clock method, time, adjudication |
| `REUSED` | the same evidence paths, the commit it was made on and why the code of this case did not change since, or which regression row covers it |
| `AUTOMATED` | the test or campaign and the CI job that runs it |
| `EXCEPTION` | the owner's words, their date and where they are recorded |

`docs/checks/check_gate_c_matrix.py` checks the fields, that every required row is there, that each evidence path exists in the repository, that the `SHA256SUMS` of each cited folder matches, and that no text file in the new evidence folder holds a Bluetooth address. A cited older folder without a checksum file gets one; its raw records do not change. `ACCEPTED` and `REJECTED` need a reference that quotes the owner, and `ACCEPTED` needs no `NOT RUN` and no `FAIL`. It never writes. It runs in the docs unit tests, so CI validates the committed matrix.

The required rows cover the lists in the RFC's Gate C section, the OTP-20 acceptance criteria and the unchecked boxes of issue #102. Rows for #120 and #127 link their ledgers, and the two host-exit rows link the owner's exception in the latter.

Alternative: extend the Gate B validator. Rejected: its rows, timing rule and decision are fixed by its own spec.

### D12 Locked phone and leak scan

A debug-only command `DELIVERY_TIMES` prints one line: phone wall and monotonic time, policy, interactive, unlocked, and per buffered event the 8-character id prefix, arrival and expiry in monotonic milliseconds. It works while delivery is blocked. The coordinator offers this as an `internal` function without code, merchant or amount. A second debug-only command, `DROP_IDENTITY_KEY`, deletes the identity key from the Android key store for the key-loss run. The damaged trust store is made with `run-as` while the app is stopped: the database is overwritten and its `-wal` and `-shm` files are deleted, since the log could repair it. In the extension the stored trust record is overwritten by a script in the extension's page over the debugging connection. Both check that the damage is there before the case is judged. A clipboard that throws cannot be made on a phone, so that case is automated.

The run on the NE2215 with default `Unlocked only`:

1. Minute 0: sharing on, page connected, phone locked. Read the time offset between phone and computer.
2. Every minute: `DELIVERY_TIMES`, so the log shows that the phone stayed locked.
3. Minute 20: post the bank notification with `cmd notification post`.
4. While locked: the page reconnects and pulls. Expected: the protected phone-state answer, no event, no push.
5. Before minute 28: unlock, pull, and see the code on the page. Post nothing else.
6. After minute 30: the phone's buffer is empty, the page no longer shows the code, and a new pull returns nothing.

`docs/checks/gate_c_timing.py` judges a JSON file with these times: locked from 0 to the unlock, event at 20 min ± 60 s, a blocked pull after the event and before the unlock, no push record in between, retrieval after the unlock and before the expiry, expiry 600 s after the arrival. The matrix states that the lock was a swipe lock and that the phone was on USB power.

`docs/checks/leak_scan.py <secrets.json> <folder>...` searches captures for the run's own codes, merchants and pairing codes as UTF-8, UTF-16, hex and Base64 at all three offsets. It reports file and kind, never the value, and has a self-test that plants a value. It runs over the phone log, the app's data folder (`run-as`), the bridge's error output, page and worker consoles, and the test profile's storage with its sync folder.

The backup is made with the local transport on the OnePlus 6T, whose userdebug build allows `adb root` to read the archive. If that fails: write markers into the three settings, back up, delete the debug app's settings, restore, and show that the markers did not come back while a bank pattern did. The former backup transport is selected again after the run.

Content scripts and release files have no run: their rows cite the manifest and bundle tests of the extension and `releaseHookGuard`, as `AUTOMATED`.

### D13 Physical runs

Automated checks are green first; then one commit is frozen and all runs name it. A defect is fixed test-first, and the rows that its code touches run again. When `master` moves after the freeze, the branch is updated, and the product files of the merge are compared with the frozen commit: rows whose code changed run again, and the manifest names both commits.

- New: locked phone; Bluetooth permission revoked and the app process ended during a protected session; Bluetooth off and on on phone and computer during a pull or push; ninth client; bridge removed and replaced while connected; key loss and a damaged trust store on phone and extension; backup content; leak scan; notifications blocked on the phone; a connect to a phone that stopped sharing after it was found. The bridge ends that connect with its own setup limit of 20 s, so the answer at 30 s is shown by tests only and its row is `AUTOMATED`.
- Regression, on Windows and on macOS: pair, pull, push, manual and automatic copy, a copy that fails visibly, disconnect, reconnect, Bluetooth off and on, end of page, browser and bridge, removal, two phones with one failing.

Device settings are recorded before and put back after. An agent that ran no case adjudicates the raw records. Then the owner is asked to accept or reject Gate C, with the list of exceptions, what is not shown and that Gate B's matrix is still open. The pull request closes the issue only on an acceptance.

## Risks / Trade-offs

- [A step that hangs keeps its thread after the erasure] → it has no keys, its records are discarded and it holds no shared pairing slot; the next connection has its own state.
- [The page notices a silent bridge 5 s later] → the bridge answers by itself at 30 s, so only a broken bridge takes 35 s.
- [Seeded campaigns can miss a path that guided fuzzing finds] → the matrix says so; the seed and count are recorded.
- [A swipe lock is weaker than a PIN] → the owner chose it; the row names it under `not_shown`.
- [The runs touch shared phones] → agree with the other threads first, use the debug apps only, restore the settings.
- [Keeping the bank's notification when Veles cannot post shows the code in the bank's own notification] → that is what the user would see without Veles; removing it would lose the code.

## Migration Plan

None. Nothing stored changes its form. A restored backup lacks three settings, which then have their defaults.

## Open Questions

None.
