Planning: detailed

# Protocol Checks Complexity Pay-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the 37 functions of the protocol checks, their oracle and their tests above the cognitive complexity limit to 15 or less, with no behaviour change.

**Architecture:** Each function is split into functions of the same file. The order of checks, errors and effects stays as the "Decisions" of `design.md` say. The code was written and measured in a scratch clone at `00551f9` and is kept in `patches/`.

**Tech Stack:** Node 22 or later with `node:test`; Python 3.8 or later, standard library.

**Spec:** `design.md` and `brainstorm.md` of this change. No requirement changes, so there is no delta spec.

## Global Constraints

- Split, rename or move only; no behaviour change, no dependency, no change in `protocol/v1/` or `protocol/docs/`.
- Every function scores at most 15; no exemption, and no baseline number edited by hand.
- No assertion of a test is lost or weakened, and no test name changes.
- The exported names of the modules stay. `crypto.mjs` and `oracle.py` share no code.
- `oracle.py` uses the standard library only and runs on Python 3.8.
- Run commands from the repository root. File names below are relative to `protocol/checks/`.

## Review Focus

The comparison ran each of these on old and new code. Compare each with `design.md` in the review of its task.

- A fragment declares a huge total or an index outside its space: it is refused before a buffer is allocated.
- A trace holds a step that two rules refuse: the same rule as before names the refusal.
- A bridge request is malformed and reuses a live id, or arrives after the port closed: the host closes with the same exit code and outputs.
- A committed crypto output, a negative fixture or a report is wrong or stale: the fixture fails or stays unverified, and never counts as verified.
- A fixture has a wrong field type or an unknown layout: the loader refuses it with the same list of errors.

## Order and intermediate states

Each of Tasks 1 to 6 takes its own functions off the baseline in the same commit, because the check fails when the baseline and the code disagree. The patches touch different files, so they apply in any order, and the branch passes all checks after every task. Task 6 comes last, so that Tasks 1 to 5 are proved by unchanged tests. Task 7 changes no code unless it finds a fault.

To apply a patch, run `git apply openspec/changes/pay-down-protocol-complexity/patches/<name>`. The patches leave the baseline out: the update command writes it. When a patch does not apply because `master` moved, make the same change by hand by the task's Interfaces and the "Decisions" of `design.md`, and list that in the pull request. The patch also shows the exact signatures.

**Before Task 1:** when `protocol/node_modules` is missing, run `npm ci --ignore-scripts` in `protocol/`.

**Check commands of Tasks 1 to 7:**

```bash
node protocol/checks/check.mjs
python3 -I verify/complexity/cli.py check --full
```

Expected, the **base result**: both exit 0. The first prints `tests 181`, `pass 181`, `fail 0`, twice `oracle: 18 verified, 6 delegated to openssl-check, 0 failed (anchor self-check: ok)`, twice `openssl-check: 13 verified, 0 failed`, and `check-contract-text: PASS`. The second prints `complexity: PASS`. When `master` added tests, the first run on the unchanged code gives the test count.

---

### Task 1 (tasks.md 1.1): Split the binary reader

**Files:**
- Modify: `binary.mjs`, `verify/complexity/baseline.tsv`
- Patch: `patches/1-binary.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to the file:

| Function or type | Taken from |
|---|---|
| `requireBytes(bytes, offset, size, label)`, `hexOf(bytes, start, end)`, `readUnsigned(bytes, offset, width)`, `readIntegerField(field, width, bytes, offset, out, num)` | `readField` |
| `FIELD_READERS`: a map from the field type to its reader, each `(field, bytes, offset, layouts, out, num)` → the next offset: `readBytesField`, `readLiteralField`, `readPointField`, `readSignatureField`, `readCurrencyField`, `readLengthPrefixedField` (with `readPrefixedValue`), `readCountPrefixedField`, `readInlineLayoutField`, `readDynamicBytesField` | `readField` |
| `expectedEligibility(policy, interactive, unlocked)`, `checkPolicyEligibility(num)`, `readPlainLayout(layoutId, layout, bytes, layouts, out, num)` | `validateBinary` |
| class `Reassembly(tid, budget, fr, openTransactions)`: `accept(fragment, i)`, `readHeader`, `start`, `checkReservation`, `checkContinuation`, `append`, `complete`, `checkIndexSpace`, `exceedsAttributeBudget`, `attributeBudgetError` | `reassembleTransaction` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Readers" and "Transaction ids" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the three lines of `binary.mjs`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(protocol): split the binary layout reader`.

### Task 2 (tasks.md 1.2): Split the state interpreter

**Files:**
- Modify: `state.mjs`, `verify/complexity/baseline.tsv`
- Patch: `patches/2-state.patch`

**Interfaces:** the exported functions keep their names and signatures. Produces, private to the file:

| Function or type | Taken from |
|---|---|
| `checkTxRateLiterals(node)`, `checkLimitReference(value, limitNames)`, `checkLimits(node, limitNames, seen, key)` | `validateDescriptor.checkLimits` |
| `SESSION_CLASS_NAMES`; `validateSessionClasses`, `validateRecordTypeDirections`, `validateTypeInventories`, `validateRecordTypeKeys`, `validateFrameDirections`, `validateRecordStateMachines`; `validateMachine(name, machine, limitNames)` with `validateTransition`, `validateTransitionGuards`, `validateTransitionRoles` | `validateDescriptor` |
| `validateStepShape(step, i)` with `validateSimulateShape`, `validateExpectShape`, `validateStepTarget` | `validateTraceShape` callback |
| `overrideMachineState`, `requirePublicField`, `overridePendingCreation` | `applyPersistedState` |
| `GUARD_CHECKS`: an ordered list of `[guard key or keys, check(value, scope)]`; `guardHolds(entry, guards, scope)`; `evaluateGuards(guards, scope)`, where `scope` holds `inst`, `ctx`, `states`, `trace`, `descriptor` and `reasons`; one function for each guard that needs more than a comparison | `evaluateGuards`, whose signature changes |
| `EFFECT_HANDLERS`: a map from the effect to `(inst, ctx, effect)`; `observePeerState`, `applySessionRecord`, `applyMappedEffects`, `applyRecordFlow`, `incrementCounter`, `decrementCounter`, `recordTxTime`, `requireBooleanEventKnown`, `pushMissing`, `isRecordEvent` | `applyTransition`, which becomes `(inst, t, step, ctx, descriptor, effects)` |
| `groupByPeer`, `orderedTargets`, `requireEventCount`, `checkRecordBounds`, `checkStepExpectations`, `finalStateOf` | `runTrace` |
| `isDirectionMismatch`, `applyDirectionMismatch`, `requireDeclaredType`, `DEAD_SLOT_IGNORED`, `isIgnoredByDeadSlot`, `TIME_GUARDS`, `matchTransition(candidates, inst, step, scope)` | `applyStepToInstance` |
| `resourceCaps(states)`, `incompleteBytes(p)`, `requirePositiveBytes(step, i)`; class `ResourceLedger`: `connect`, `disconnect`, `openFragment`, `closeFragment`, `offer`, `pop`, `apply(step, i, caps)`, `accounting()` and its refusals | `runResourceTrace`; replaces `resourceLimit` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Guards", "Transitions and effects" and "Error messages of the engine" in `design.md`. Compare the order of `GUARD_CHECKS` with the old `evaluateGuards` line by line.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the nine lines of `state.mjs`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(protocol): split the state trace interpreter`.

### Task 3 (tasks.md 1.3): Split the bridge checks

**Files:**
- Modify: `envelope.mjs`, `verify/complexity/baseline.tsv`
- Patch: `patches/3-envelope.patch`

**Interfaces:** the exported functions and the methods of the bridge host keep their names and signatures. A refusal function returns the refusal or `null`. Produces, private to the file:

| Function or type | Taken from |
|---|---|
| `base64Padding(text)`, `base64Value(ch, where)`, `checkPadBits(text, padding, where)` | `decodeBase64Bytes` |
| `parseMessage(jsonText, where, noun)`, `schemaRefusal(msg)`, `acceptChecked(msg, check)` | `validateEnvelope`, `validateEvent` |
| `envelopeInputRefusal(jsonText, phase, apiVersion)`, `requestTypeRefusal(msg, phase)`, `preReadyRefusal(msg)`, `postReadyRefusal(msg, apiVersion)`, `checkRequestContent(msg)` | `validateEnvelope` |
| `eventInputRefusal(jsonText)`, `eventTypeRefusal(msg)`, `eventVersionRefusal(msg, apiVersion)`, `DEFINED_CAPABILITIES`, `checkReadyContent(msg)`, `checkEventContent(msg)` | `validateEvent` |
| in the host: `REQUEST_HANDLERS`, a map from the request type to `dispatchStartScan`, `dispatchStopScan`, `dispatchConnect`, `dispatchDisconnect`, `dispatchSend` or `dispatchShutdown`; `unknownHandle`, `capacityExceeded`, `openConnection`, `connectableDevice`, `stopAllScans`, `closeAllConnections` | `dispatchPost` |
| in the host: `requestIdOf(text)` → the id or `null` | `emit`; `drainQueue` had the same lines and now calls it |
| in the host: `rejectInput(jsonText)` → `false` when the host closed without output; `isLiveRequest(requestId)`, which `dispatchPost` calls too | `feed` |
| in the host: `makeRoomForDevice()` → `false` when the cache stays full, `openScan(scanHandle)`, `countDiscovery(scan, t_ms)` → `false` when a bound drops the event | `deviceFound` |
| `DRIVING_STIMULI`; class `BridgeTraceChecker`: `step(step, i)`, one method for each kind of step and each event type, `finish()`; it takes over `completeRequest` | `traceAccept` |
| `parsedMessages(trace, from, where)`, `TIMEOUT_EXEMPT`, `checkRequestTimeouts(trace)` | `traceAccept` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Bridge host" and "Bridge traces" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the eight lines of `envelope.mjs`.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the two files: `refactor(protocol): split the bridge envelope and trace checks`.

### Task 4 (tasks.md 1.4): Split the loader, the evidence inventory and the entry script

**Files:**
- Modify: `fixture.mjs`, `evidence.mjs`, `check.mjs`, `verify/complexity/baseline.tsv`
- Patch: `patches/4-loader-evidence.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to the files:

| Function or type | Taken from |
|---|---|
| `fixture.mjs`: `SIMPLE_ESCAPES`, `scanEscape(text, i)` | `scanString` |
| `fixture.mjs`: `BYTE_STRING_TYPES`, `INTEGER_TYPES`; class `KeyMapBuilder(layouts, layoutId)`: `claim`, `claimNested`, `claimLengthPrefixed`, `addField`, `addCompositeField` | `buildKeyMap` |
| `fixture.mjs`: `checkFieldValue(value, cls, errors, at)`, `checkObjectValue(value, map, errors, at)` | `checkFieldTree` |
| `fixture.mjs`: `CATEGORY_CHECKS`, a map from the category to `checkEncodingFixture`, `checkFragmentationFixture`, `checkBridgeFixture`, `checkStateFixture` or `checkCryptoFixture`; `layoutKeyMapFor`, `checkEncodingRejection`, `checkFragmentHex`, `lacksMutationStatement`, `expectedEffectCount`, `checkAcceptedState`, `checkRejectedCrypto` | `checkFixture` |
| `evidence.mjs`: `skipQuoted(source, start)`, `skipLineComment(source, start)`, `bodyStart(source, start)`, `bodyEnd(source, open)` | `extractTests` |
| `evidence.mjs`: `requireCheckFiles(checksRoot)`, `requireCommittedTest(checksRoot, id, file, name)` | `namedCheckMap` |
| `check.mjs`: `validateEvidenceIds(entry)` | `validateManifestEvidence` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Loader" and "Evidence" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the seven lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the four files: `refactor(protocol): split the fixture loader and evidence checks`.

### Task 5 (tasks.md 1.5): Split the crypto checks and the oracle

**Files:**
- Modify: `crypto.mjs`, `protocol/tools/crosscheck-vectors/oracle.py`, `verify/complexity/baseline.tsv`
- Patch: `patches/5-crypto-oracle.patch`

**Interfaces:** the split functions keep their names and signatures. Produces, private to the files:

| Function or type | Taken from |
|---|---|
| `crypto.mjs`: `NEGATIVE_CHECKS`, a map from the deviation type to `checkConfirmationMismatch`, `checkPointRejection`, `checkSharedSecretIdentity`, `checkSignatureRejection` or `checkRecordTampering`; `negativeError`, `CONFIRMATION_BLINDING`, `requireDistinctions`, `distinctionErrors`, `requireForcedPeerPoints`, `requireIdentityAbort`, `requireMutationScope` | `checkNegative` |
| `crypto.mjs`: `verifyNegativeFixture(fixture, fixturesById, reports)` and `verifyPositiveFixture(fixture, reports)`, each → whether the reports cover the fixture; `requireOutputSet`, `requireRecomputedOutputs`, `requireReportMapping` | `verifyCryptoFixtures` |
| `oracle.py`: `NEGATIVE_CHECKS`, a dictionary from the deviation type to `check_confirmation_mismatch`, `check_point_rejection`, `check_shared_secret_identity`, `check_signature_rejection` or `check_noncanonical_signature`, each `(fixture, base)` → the list of proved outputs; `require_declared_stage`, `distinction_errors`, `decode_forced_points`, `require_high_s_variant`, `require_der_variant` | `check_negative` |
| `oracle.py`: `parse_arguments(args)`, `anchor_selfcheck_failures()`, `verify_fixture(fixture, fixtures_by_id)` → the report entry, `verify_negative_fixture`, `verify_positive_fixture`, `output_mismatches`, `skipped_entry`, `verified_entry`, `count_status` | `main` |

- [ ] **Step 1: Apply the patch** and compare it with the rules "Crypto" and "Oracle" in `design.md`.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the four lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result.
- [ ] **Step 4: Commit** the three files: `refactor(protocol): split the crypto fixture checks and the oracle`.

### Task 6 (tasks.md 2.1): Split the tests

**Files:**
- Modify: `contract.test.mjs`, `bridge.test.mjs`, `gate-b-journeys.test.mjs`, `gate-b-matrix-journeys.test.mjs`, `state.test.mjs`, `verify/complexity/baseline.tsv`
- Patch: `patches/6-tests.patch`

**Interfaces:** every test keeps its name. Produces, private to the files:

- `contract.test.mjs`: `assertFragmentOutcome(got, expect, where)` with `assertCompletedOutcome`, `assertIgnoredOutcome` and `assertRejectedOutcome`; `assertCanonicalFrames(frames, { len, mtu, p, emptyFinal })`, `assertRoundTrip(L, form)`.
- `bridge.test.mjs`: `SYNTHETIC_DRIVERS`, `driveSynthetic(host, step, fixtureId, i)`.
- `gate-b-journeys.test.mjs`: `stepFailures(step, expected, where, failures)`, `valueFailures(step, field, planned, rules, where, failures)`.
- `gate-b-matrix-journeys.test.mjs`: `isObject(value)`, `rowFailures(row, index, defined, cited)` → the failures of the row; it adds the cited journeys to `cited`.
- `state.test.mjs`: `LIMIT_REFERENCE_KEYS`, `assertLimitReferences(node, limitNames, seen, key)`.

- [ ] **Step 1: Apply the patch** and compare it with the rule "Tests" in `design.md`. Check that every assertion that leaves a test arrives in a helper that the test calls for the same input.
- [ ] **Step 2: Update the baseline.** `python3 -I verify/complexity/cli.py update`. Expected: the diff of `baseline.tsv` only removes the six lines of these files.
- [ ] **Step 3: Run the check commands.** Expected: the base result, still with 181 tests.
- [ ] **Step 4: Commit** the six files: `test(protocol): split the complex protocol tests`.

### Task 7 (tasks.md 3.1): Checks

- [ ] **Step 1: Check the baseline.** `grep '^protocol/' verify/complexity/baseline.tsv` prints nothing.
- [ ] **Step 2: Run the check commands** once more. Expected: the base result.
- [ ] **Step 3: Compare the command lines** with the base commit. Extract it with `git archive $(git merge-base origin/master HEAD) protocol | tar x -C <new temporary folder>`, link this worktree's `protocol/node_modules` into its `protocol/`, and create `build/protocol/` in it, because the oracle writes its report there and creates no folder. Run each command there and here from the root of the tree. Expected: the same output and exit code, which is the number in brackets, and, after the first command, the same `build/protocol/crosscheck-oracle-committed.json`. A Python traceback names other line numbers and functions; compare only its last line.
  - `python3 protocol/tools/crosscheck-vectors/oracle.py protocol/v1/fixtures/crypto.json` (0), the same with a missing file (1), with a copy of `crypto.json` in which one digit of an expected output is changed (1), and with two file arguments (2)
  - `node protocol/checks/evidence.mjs protocol/v1` (0)
- [ ] **Step 4: Check the Python version.** `python3 -c "import ast; ast.parse(open('protocol/tools/crosscheck-vectors/oracle.py').read(), feature_version=(3, 8))"` exits 0.

Fix what fails, and never weaken a check. The verify gate's `task-end` level runs before the push, as `.agents/hooked-rules/repo-pre-push-checks.md` says.
