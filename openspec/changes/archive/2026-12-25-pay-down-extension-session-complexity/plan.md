Planning: detailed

# Extension Pairing, Session and Trust Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the twenty extension functions that are still above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks and effects stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `9b7982a` and is kept in `patches/`.

**Tech Stack:** TypeScript, Vite, Vitest, ESLint, Prettier, Playwright, Chrome MV3 with Native Messaging.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- Every assertion of an existing test stays; new tests use no real time.
- Never regenerate, replace or commit a signing key.
- Run commands from the repository root unless a step names `web-extension/`.

## Review Focus

Task 1 pins each of these cases, which no test pinned before:

- The link is lost or the user cancels while the pairing commit is sent: a cancelled attempt deletes the pending record, an aborted one or a lost link keeps it for the recovery.
- The deadline passes or the session is torn down while the confirm is sealed: every derived key is erased and nothing is sent.
- The upgrade of the stored phone to `active` fails or takes too long: the session does not open.
- A handler fails after its error reply: that reply is still sent (any other reply is dropped). A reply after the handler returned is refused and takes no sequence number.
- The stored phones are damaged (key without data, another identity, more than 256 phones, a broken clock): the store refuses them.

## Order and intermediate states

Task 1 changes tests only, and they pass on the unsplit code. Tasks 2 to 5 each take their own functions off the
baseline in the same commit, because the check fails when the baseline and the code disagree. Task 5 comes after the
shipped code, so that the old tests check that split first. The patches apply in the order of their numbers: patches 1
and 5 both change `test/session/record.test.ts`. After every task the branch builds and all checks pass. Tasks 6 and 7
change no code unless they find a fault.

Prepare once: `./gradlew rustWasm` from the root, then `npm ci` in `web-extension/`.

To apply a patch, run `git apply openspec/changes/pay-down-extension-session-complexity/patches/<name>`. When one does
not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of
`design.md`, and list that in the pull request. The patches do not contain `verify/complexity/baseline.tsv`.

**Check commands of Tasks 2 to 5**, side by side: in `web-extension/` `npm test`, `npm run typecheck`, `npm run lint` and
`npm run format:check`; from the root `python3 -I verify/complexity/cli.py check --full`. Expected: all pass, with
`complexity: PASS`.

---

### Task 1 (tasks.md 1.1): Characterization tests

**Files:**
- Test, in `web-extension/test/`: `connector/revocation-integration.test.ts`, `pairing/activation.test.ts`, `pairing/client-machine.test.ts`, `session/engine-handshake.test.ts`, `session/engine-records.test.ts`, `session/record.test.ts`, `trust.test.ts`
- Patch: `patches/1-characterization-tests.patch`

- [ ] **Step 1: Apply the patch.** It adds 15 tests:

| File | Asserts |
|---|---|
| `revocation-integration` | whether the pending record stays after a failed commit send, for an aborted and a cancelled attempt and a lost link |
| `activation` | the commit bytes are erased after the reply; the handler commits only in the recovery class |
| `client-machine` | the link starts its tick only for a positive interval |
| `engine-handshake` | a confirm sealed after the deadline or after a teardown (keys erased); a stored-phone upgrade that is late, fails, or fails after a teardown |
| `engine-records` | a handler that fails after its error reply; the first failed reply decides the stage; a late reply; a handler that outlives the idle deadline |
| `record` | a control character in the reason of an `app_error` is refused |
| `trust` | only the key or another identity survives; more than 256 phones; a clock that is not finite or is negative |

- [ ] **Step 2: Run them on the unsplit code.** In `web-extension/`: `npx vitest run test/connector/revocation-integration.test.ts test/pairing/{activation,client-machine}.test.ts test/session/{engine-handshake,engine-records,record}.test.ts test/trust.test.ts`. Expected: PASS. They describe today's behaviour, so a failure means that the test is wrong. Run `npm run typecheck`, `npm run lint` and `npm run format:check` too.
- [ ] **Step 3: Commit** `test(web-extension): pin the session and pairing branches before the split`.

### Task 2 (tasks.md 2.1): Split the pairing link and the activation handler

**Files:**
- Modify: `web-extension/src/pairing/link.ts`, `web-extension/src/pairing/activation.ts`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-pairing.patch`

**Interfaces:** nothing exported changes. Produces, private to each file:

| File | Function | Taken from |
|---|---|---|
| `link.ts` | `requireOwned(isCancelled, isAborted): void`, `clientMachineFor(deps, isUnowned): ClientMachine`, `startTicking(deps): void` | `start` |
| | `isUnowned(): boolean`, `async rejectUnowned(): Promise<never>` | same, the repeated check of an ended attempt |
| | `async process(bytes): Promise<void>`, `async exchange(bytes): Promise<void>`, `async releaseUnowned(): Promise<void>` | the callback in `receive`, which becomes `this.queue.then(() => this.process(bytes))` |
| `activation.ts` | `async #onPrepare(recovery, et, body, reply): Promise<void>` | `handle` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "An ended attempt" and "Startup" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the two `link.ts` lines and the `activation.ts` line.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the three files: `refactor(web-extension): split the pairing link and activation steps`.

### Task 3 (tasks.md 2.2): Split the session engine and the body check

**Files:**
- Modify: `web-extension/src/session/engine.ts`, `web-extension/src/session/record.ts`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-session.patch`

**Interfaces:** nothing exported changes. Produces, private to each file:

| File | Function or type | Taken from |
|---|---|---|
| `engine.ts` | `SignatureInputs`, `SealedConfirm { keys, input, record }`, `async isValidSignature(peerKey, transcript, signature): Promise<boolean>`, `#decodePhoneSignature(bytes)`, `#signatureInputs(state)`, `async #sealConfirm(state, inputs, signature, clientSignature): Promise<SealedConfirm \| null>`, `#installConfirm(state, sealed, signature, clientSignature): SessionEffect[]` | `#onPhoneSignature` |
| | `async #acceptPhoneConfirm(state, bytes, confirmed)`, `async #upgradeMirror(state, proof): Promise<SessionEffect[] \| null>` | `#onPhoneConfirm` |
| | `async #withHeartbeat(state, effects)` | `#onProtectedRecord` |
| | `ReplyLog { sends, terminalError, failure, accepting, chain }`, `#admits(state, type): boolean`, `#reply(state, replies, type, body): Promise<void>`, `#failedDelivery(replies, error)`, `#completedDelivery(opened, replies, closeAfterReply)` | `#deliver` |
| | `#sessionHandler(state, record, peerId, prefix, sessionClass): ApplicationHandler \| null` | `#authenticate` |
| `record.ts` | `requireAppErrorBody(body)`, `requirePolicyStateBody(body)` | `requireBody` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Confirm", "Phone confirm", "Delivery" and "Bodies" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the five `engine.ts` lines and the `record.ts` line of `src/session/`.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the three files: `refactor(web-extension): split the session engine steps`.

### Task 4 (tasks.md 2.3): Split the trust transaction

**Files:**
- Modify: `web-extension/src/trust/repository.ts`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-trust.patch`

**Interfaces:** nothing exported changes. Produces, private methods taken from the lock callback of `update`: `async loadSnapshot(): Promise<TrustSnapshot>`, `async createSnapshot()`, `async retainedPeers(peers)`, `async isRetained(peer, now): Promise<boolean>`.

- [ ] **Step 1: Apply the patch** and compare it with the rule "Trust" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the `repository.ts` line.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the two files: `refactor(web-extension): split the trust store transaction`.

### Task 5 (tasks.md 3.1): Split the test functions

**Files:**
- Modify, in `web-extension/test/`: the eight files of the table; `verify/complexity/baseline.tsv`
- Patch: `patches/5-tests.patch`

**Interfaces:** produces, private to each file:

| File | Functions |
|---|---|
| `connector/contract-oracle.ts` | `apiOffer(message)` |
| `gate-b/transport.ts` | `assertLifetimes`, `assertExpected`, `assertRepeatedPull` |
| `gate-b/import-guard.test.ts` | `importTarget` |
| `pairing/enrollment-scenarios.test.ts` | `onPrepare`, `observeEarlyPrepare`, `observePrepare` |
| `pairing/enrollment.test.ts` | `expectAcceptedIdentity` |
| `protocol-fixtures.test.ts` | `checkedHexOutputs` |
| `session/record.test.ts` | `expectEmptyBodyRoundTrip`, `expectTrailingByteRefused`, `expectRemovalBody` |
| `session/scenarios.test.ts` | functions `simulatedType`, `simulatedSequence`, `nextSequence`, `opensRecord`, `outboundBody`, `expectStepSnapshots`, `expectMirrorReloaded`; one method per kind of step, called from `execute` and `send` |

- [ ] **Step 1: Apply the patch** and check in its diff that every removed `expect` or thrown check is added again.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the last ten `web-extension/` lines, and `grep web-extension/ verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 3: Run the check commands.** The number of tests is the same as after Task 4 (1489 passed and 3 skipped at `9b7982a`).
- [ ] **Step 4: Commit** the nine files: `test(web-extension): split the session and pairing test helpers`.

### Task 6 (tasks.md 4.1): Checks

- [ ] **Step 1: Run the check commands**, then in `web-extension/`, one after the other because they write the same folders: `npm run build`, `npm run test:bundle`, `npm run package`. Expected: all pass.
- [ ] **Step 2: Run the Kotlin loopback.** `./gradlew sessionLoopbackCheck`. Expected: BUILD SUCCESSFUL, no failed test (34 tests in five files at `9b7982a`).
- [ ] **Step 3: Run the browser scripts** on the built `dist/`, side by side, in the image `mcr.microsoft.com/playwright:v1.58.2-noble`, from `web-extension/`: `docker run --rm --ipc=host --user $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/w:ro -w /w <image> node scripts/<name>.mjs`. Expected: `test-browser` and `test-history-browser` exit 0. `test-connector-browser` failed before this change too, after the line `BLOCKED: CDP freeze returned success …`, with `Target page, context or browser has been closed` (seen at `5a12058`); it must fail no assertion before that line. Name this in the pull request.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.

### Task 7 (tasks.md 4.2): Chrome on Windows with a phone

Load the `homepc` skill first and run `homepc ensure`. Use one phone that no other task holds, the NE2215 or the OnePlus 6T. The computer, the phones and the native host's registry entry are shared with other tasks: check that nobody uses them before you change one. When the phone or the computer cannot be reached, ask the owner as `task-run`'s Park says; never report the run as done.

- [ ] **Step 1: Prepare** the phone and Chrome as Task 20, Steps 1 and 2, of `openspec/changes/archive/2026-12-25-otp-17-chrome-connector-ux/plan.md` says, with this commit's development build and one phone. The phone setup itself is in Task 10, Steps 1 and 2, of `openspec/changes/archive/2026-12-23-otp-13-memory-buffer-delivery-policies/plan.md`; the Chrome setup is in `docs/otp-12-gate-b-runbook.md` "Common commands" and `docs/otp-10-physical-runs.md`. The phone's build must match `master`; compare certificates before an install, and on a signer mismatch stop and ask. Never clear app data. Never write a pairing code, OTP, key or installation id into a record.
- [ ] **Step 2: Run the scenarios**, posting test notifications with a new six-digit code each time, the phone unlocked and its display on:

| Scenario | Expected | Split code it runs |
|---|---|---|
| Pair with a wrong code | `Pairing did not work …`, nothing added | `process`, a refused exchange |
| Start a pairing and cancel it, then start another | the first adds nothing, the second can start | `cancel`; `rejectUnowned` when the cancel comes during the connect |
| Pair with the right code | the same fingerprint on both sides; the phone connects without another click | `start`, `exchange`, the trust transaction, signature, confirm and the upgrade to `active` |
| Reload the page while a pairing runs | after the reload the phone is either paired and connects, or not listed and can be paired again | cancellation by the page's teardown; activation recovery when the pending record survived |
| One OTP, then three in quick order, then Refresh | one card per code | `#deliver`, `#reply`, `requireBody` |
| Disconnect, Connect, then a new OTP | the row changes each time and the OTP arrives | the whole handshake with an `active` phone |
| Reload the page | the phone reconnects by itself | stored snapshot, handshake |
| Leave the connected page alone for four minutes, then post an OTP | still connected, the OTP arrives | `#withHeartbeat`, idle deadline |
| Turn the phone's Bluetooth off and on, start sharing again if the phone asks for it | the page shows the loss; after the reconnect a new OTP arrives | lost link, a new handshake |
| Remove the phone on the page while connected | the row goes, and the phone no longer lists the computer | removal bodies, the trust transaction |

The run does not reach the abort branches of `link.ts` (a trust reset during a pairing) for certain; unit tests cover them. Say so in the record.

- [ ] **Step 3: Read** the console of the connector page and its diagnostics for the whole run. Expected: no uncaught exception and no `protocol_violation`. When a result differs, repeat it with a build of the base commit before you call it a fault of this change.
- [ ] **Step 4: Restore** the phone's settings and listener access, remove a test pairing that is left on either side, stop sharing and run `homepc session end`. Write the commit, phone, Android, Windows and Chrome versions and each result to `device-run.md` in this change folder, and commit it: `docs(web-extension): record the session complexity device run`.

## Pull request

The title is `refactor(web-extension): pay down the pairing and session complexity`. The body holds `Closes raidenyn/veles-android#222`, the scores before and after, the Chrome run and the entries under "Decided without you" in `brainstorm.md`.
