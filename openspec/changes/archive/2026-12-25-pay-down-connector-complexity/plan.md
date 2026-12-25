Planning: detailed

# Extension Connector Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the fifteen connector functions above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks and effects stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `5a12058` and is kept in `patches/`.

**Tech Stack:** TypeScript, Vite, Vitest, ESLint, Prettier, Playwright, Chrome MV3 with Native Messaging.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No existing test is changed; new tests use no real time.
- Never regenerate, replace or commit a signing key.
- Run commands from the repository root unless a step names `web-extension/`.

## Review Focus

Task 1 pins the first four cases, which had no direct test. The fifth had no test that failed without the guards of
the moved steps; the branch review found that. `test/connector/sessions.test.ts` now has one test that fails when the loop
guard and the send guards are both gone, and two that pin the erasure of owed records.

- An error of the host names a handle that does not belong to its request, or a connection that was replaced: it is refused at the same stage as before.
- The user disconnects while a record waits: it ends as `user`; when the link is lost it ends as `loss`.
- A phone is found again by a second search: it belongs to the new search and loses an old hint.
- A listener of the page throws: the port closes once, and nothing more is delivered.
- A link that ends in the middle of a session step: no later effect of the step runs, and the page can connect again.

## Order and intermediate states

Task 1 changes tests only, and they pass on the unsplit code. Tasks 2 to 4 each take their own functions off the
baseline in the same commit, because the check fails when the baseline and the code disagree. After every task the
branch builds and all checks pass. Tasks 5 and 6 change no code unless they find a fault.

Prepare once: `./gradlew rustWasm` from the root, then `npm ci` in `web-extension/`.

To apply a patch, run `git apply openspec/changes/pay-down-connector-complexity/patches/<name>`. When one does not
apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`,
and list that in the pull request.

**Check commands of Tasks 2 to 4**, side by side: in `web-extension/` `npm test`, `npm run typecheck`, `npm run lint` and
`npm run format:check`; from the root `python3 -I verify/complexity/cli.py check --full`. Expected: all pass, with
`complexity: PASS`.

---

### Task 1 (tasks.md 1.1): Characterization tests

**Files:**
- Test: `protocol.test.ts`, `port.test.ts`, `state.test.ts`, `lifecycle.test.ts` and `view-model.test.ts` in `web-extension/test/connector/`
- Patch: `patches/1-characterization-tests.patch`

- [ ] **Step 1: Apply the patch.** It adds these tests:

| Group | Asserts |
|---|---|
| `validateInbound — the stage of each correlation failure` | the stage of ten wrong errors, five wrong scan states and five events of the wrong phase; three errors that are accepted |
| `NativeConnectorPort — local refusals and uncorrelated failures` | a throwing id hook gives `request_id_hook` and posts nothing; an unsupported `ready` without a request closes the port with one `incompatible_api` |
| `ConnectorState — what an inbound event does` | `user` against `loss`, then `stale`; a violation for each handle that never existed; the move of a device to another scan |
| `fails closed when a listener throws` | one delivery, one close, one loss |
| `status texts and controls by state` | the reconnect, phase and scan texts, `host.state`, and the search, stop and shutdown controls |

- [ ] **Step 2: Run them on the unsplit code.** In `web-extension/`: `npx vitest run test/connector/{port,protocol,state,view-model,lifecycle}.test.ts`. Expected: PASS. They describe today's behaviour, so a failure means that the test is wrong. Run `npm run typecheck` and `npm run lint` too.
- [ ] **Step 3: Commit** `test(web-extension): pin the connector branches before the split`.

### Task 2 (tasks.md 2.1): Split the envelope checks and the port

**Files:**
- Modify: `web-extension/src/connector/protocol.ts`, `web-extension/src/connector/port.ts`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-envelope.patch`

**Interfaces:** nothing exported changes. Produces, private to each file (`string | null` is the stage of the first contradiction):

| File | Function or type | Taken from |
|---|---|---|
| `protocol.ts` | `scanRequestMismatch(status, handle, pending, context): string \| null` | `validateScanState` |
| | `PendingRequest`, `ErrorHandles { scan, connection }`, `isOptionalHandle(value)`, `hasErrorFields(value): boolean` | `validateError` |
| | `errorRequestMismatch(code, handles, pending, context)`, `errorOperationMismatch(code, handles, pending, operationHandle, context)`, `unknownErrorHandle(handles, context)`, `errorGenerationMismatch(handles, pending, context)`, each `string \| null` | same |
| | `fitsPhase(value, context): boolean` | `validateInbound` |
| `port.ts` | `validVersionList(versions)`, `validVersionRange(range)`, each `boolean` | `validApiOffer` |
| | `validRequestFields(kind, fields)` in place of `validateRequestFields`, `validKindFields(kind, fields)`, `validConnectTarget(fields)`, each `boolean` | `validateRequestFields` |
| | `localFailure(error)`, `requestRefusal(kind, fields): ConnectorFailure \| null` | `startRequest` |
| | `requestIdOf(message)`, `rejectIncompatible(message)`, `rejectInvalid(message, invalidStage)` | `handleMessage` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Order of the error checks" and "Order of the request refusals" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the three `protocol.ts` and the four `port.ts` lines.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the three files: `refactor(web-extension): split the connector envelope checks`.

### Task 3 (tasks.md 2.2): Split the state, the controller, the gate and the sessions

**Files:**
- Modify: `state.ts`, `controller.ts`, `lifecycle.ts` and `sessions.ts` in `web-extension/src/connector/`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-state-and-sessions.patch`

**Interfaces:** nothing exported changes. Produces, private:

| File | Function | Taken from |
|---|---|---|
| `state.ts` | `connectionApplication(handle)`, `applyDisconnected(event)`, `applyError(event)`, each `EventApplication` | `apply` |
| | `updateDevice(existing, scan, event, advertisementBytes): void`, `addDevice(scan, event, advertisementBytes): boolean`, `oldestUnconnectedDevice(): string \| undefined` | `applyDeviceFound` |
| `controller.ts` | `acceptScan(event)`, `acceptConnection(event)`, `emitRecord(event)`, `takeRequestContext(requestId, kind): RequestContext \| undefined` | `handleEvent` |
| `lifecycle.ts` | the closures `deliverNext(): void`, `finishEnded(): void` | `pump` |
| `sessions.ts` | `provesPeer(session, peerId, stage, proof): boolean` | the verifier |
| | `async applySend(session, generation, effect): Promise<boolean>`, `async applyAuthenticated(session, generation, effect): Promise<void>` | `apply` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Order of an event in the controller", "State", "Gate" and "Sessions" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the two `state.ts`, the two `sessions.ts`, the `controller.ts` and the `lifecycle.ts` lines.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the five files: `refactor(web-extension): split the connector state and session steps`.

### Task 4 (tasks.md 2.3): Split the view model and the bootstrap

**Files:**
- Modify: `web-extension/src/connector/view-model.ts`, `web-extension/src/connector.ts`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-page.patch`

**Interfaces:** nothing exported changes. Produces, private:

- `view-model.ts`, from `buildViewModel`: `mayUseBle(phase, guidance, context)`, `deviceRows(snapshot, ble)`, `connectionRows(snapshot, context, ble)`, `scanText(snapshot, activeScan)`, `reconnectText(reconnect)`, `phaseText(phase)`, `hostState(phase)`, `hostView(phase, ready)`, `reconnectLabel(guidance)`, `controls(snapshot, activeScan, ble, { phase, guidance, shuttingDown })`.
- `connector.ts`, from `bootstrapOwnedConnector`: `answerLauncherPing()`, `renderLifecycleUnavailable(document)`.

- [ ] **Step 1: Apply the patch** and compare it with the rule "Bootstrap" in `design.md`; no text of the page changes.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the `buildViewModel` and `bootstrapOwnedConnector` lines.
- [ ] **Step 3: Run the check commands.**
- [ ] **Step 4: Commit** the three files: `refactor(web-extension): split the connector view model and bootstrap`.

### Task 5 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep 'web-extension/src/connector' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run the check commands**, then in `web-extension/`, one after the other because they write the same folders: `npm run build`, `npm run test:bundle`, `npm run package`. Expected: all pass.
- [ ] **Step 3: Run the browser scripts** on the built `dist/`, side by side, in the image `mcr.microsoft.com/playwright:v1.58.2-noble`: `docker run --rm --ipc=host --user $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/w:ro -w /w <image> node scripts/<name>.mjs`. Expected: `test-browser` and `test-history-browser` exit 0. `test-connector-browser` fails also on the base commit, after the line `BLOCKED: CDP freeze returned success …`, with `Target page, context or browser has been closed`; it must print that line and fail no assertion before it. Name this in the pull request.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.

### Task 6 (tasks.md 3.2): Chrome on Windows with a phone

Load the `homepc` skill first and run `homepc ensure`. Use the NE2215. When the phone or the computer cannot be reached, ask the owner as `task-run`'s Park says; never report the run as done.

- [ ] **Step 1: Prepare** the phone and Chrome as Task 20, Steps 1 and 2, of `openspec/changes/archive/2026-12-25-otp-17-chrome-connector-ux/plan.md` says, with this commit's development build and only the NE2215. The phone setup itself is in Task 10, Steps 1 and 2, of `openspec/changes/archive/2026-12-23-otp-13-memory-buffer-delivery-policies/plan.md`; the Chrome setup is in `docs/otp-12-gate-b-runbook.md` "Common commands" and `docs/otp-10-physical-runs.md`. The phone's build must match `master`; compare certificates before an install, and on a signer mismatch stop and ask. Never clear app data. Never write a pairing code, OTP, key or installation id into a record.
- [ ] **Step 2: Run the scenarios**, posting test notifications with a new six-digit code each time, the phone unlocked and its display on:

| Scenario | Expected | Split code it runs |
|---|---|---|
| Open the page | the bridge's version and `Connector ready.` | bootstrap, gate, `ready` check, host view |
| Open the connector from the popup while its tab is open | the open tab gets the focus | launcher ping |
| Search, then Stop search | the texts `Searching …` and `Not searching.`; the phone is listed | scan requests and events, devices, scan text |
| Pair the phone from the page | it connects without another click | connect request, verifier, session steps |
| One OTP, then three in quick order | one card per code | message check, record delivery |
| Refresh | still one card per code | send request and its `sent` answer |
| Disconnect, then Connect | the row changes each time, and a new OTP arrives | user close, new generation |
| Reload the page | the phone reconnects by itself | gate end, bootstrap, `authenticated` stage |
| Turn the phone's Bluetooth off, wait for the last attempt, turn it on, start sharing, connect | the reconnect text counts the attempts; then a new OTP arrives | lost link, reconnect text, wire errors |
| End the host process | the bridge restarts and the phone reconnects | port loss, pending requests |
| Remove the phone on the page while connected | the row goes, and the phone no longer lists the computer | removal, `terminated` step |

- [ ] **Step 3: Read** the console of the connector page and its diagnostics for the whole run. Expected: no uncaught exception and no `protocol_violation`.
- [ ] **Step 4: Restore** the phone's settings and listener access, remove a test pairing that is left on either side, stop sharing and run `homepc session end`. Record the commit, phone, Android, Windows and Chrome versions and each result for the pull request.

## Pull request

The title is `refactor(web-extension): pay down the connector complexity`. The body holds `Closes raidenyn/veles-android#215`, the scores before and after, the Chrome run and the entries under "Decided without you" in `brainstorm.md`.
