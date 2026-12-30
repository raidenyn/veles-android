# Cryptographic review, round 2

**Reviewed commit:** `ebc45f5602e8cf626f18e34613cacf34657e6a4a`, compared with `63d39d6b745d1ab6942964d140e4b497d272be00`.

**Result:** CRYPTO-01 is fixed. CRYPTO-02 is documented, as the owner decided. I found no new fault in this part.

## 1. Earlier findings

### CRYPTO-01 (low), guess budget reset by a restart of sharing: `fixed`

- **One budget for the process:** `android/app/src/main/java/me/nagaev/veles/pairing/di/PairingModule.kt` provides one `PairingAdmission` as a Hilt singleton. `SharingService.kt` passes it to each new `PairingEndpoint`.
- **Kept over a process end:** `PairingAdmission.chargeAttempt` stores the charge through `PairingBudgetStore` before it answers `Allow`. A failed write refuses the attempt.
- **Record rules** (`PairingBudgetStore.kt`): times of the same boot count; times of another boot do not. Damaged content counts as five attempts made now. The file is synced and then renamed.
- **Connection ids:** `ConnectionSerials` makes them unique for the process, so a restart cannot meet an old per-connection `pA` counter.
- **Tests in the repository:**
  - `SessionHostRoutingTest`: `a_second_endpoint_keeps_the_rolling_attempt_budget`, `a_second_endpoint_offers_a_fresh_pa_to_its_first_connection`
  - `PairingAdmissionTest`: `newProcessKeepsTheBudget`, `failedSaveRefuses`, `savesBeforeItAllows`
  - `PairingBudgetStoreTest`: all 10 cases
- **My own test**, in a scratch copy: start the real `SharingService`, charge 5 attempts, stop it by its Stop action, start a second service. The sixth attempt is refused. A new `PairingAdmission` that reads the file the app wrote also refuses. This repeats the round 1 proof, which failed on the old code.

### CRYPTO-02 (low), record type and length are visible: `fixed`, by the owner's decision to document it

- `protocol/docs/veles-v1.md`, record header section: someone who listens nearby sees the type and the length of each record, not its content.
- `docs/user/privacy.mdx`: someone nearby can see that phone and computer talk, and the size of each message, but not the code.
- The wire format did not change. No test checks these sentences; I checked them by reading.

## 2. New findings

None.

Checked because the changes could have caused a fault:

| Risk | Result |
|---|---|
| The single operation slot now lives as long as the process, so a leaked slot would block pairing until the app ends | No leak found. Each machine releases only the slot it took. `SessionHost.shutdown` tears down every generation and has a forced path (`eraseNow`). A step still queued after shutdown is refused because its generation has ended. |
| An old connection clears counters of a new window through `onWindowClosed` | Harmless. Only the per-ID and per-connection counters are cleared. The rolling limit of 5 in 300 s stays, and a window lasts 300 s. |
| Erasing a response also destroys the returned value | No. Kotlin (`copyOfRange`) and TypeScript (`slice`) return copies. Tests: `PairingExecutionTest.the_wrapper_erases_every_command_response_and_the_code`, `web-extension/test/pairing/core.test.ts` "erases every command and response of a whole pairing". |
| `VelesPairingCore.start` now erases the caller's code | Safe. The window hands out a copy. |
| The deadline job closes a newer window, or closes too early after sleep | No. It checks the generation and reads the clock again. Tests: `an_old_deadline_leaves_a_new_window_open`, `a_clock_that_lags_makes_the_job_wait_again`. |
| The new `refused` result in `web-extension/src/connector/sessions.ts` weakens reconnect | No. A forged `preauth_reject` gives at most one extra attempt per phone and port, with a full new handshake. |

Unchanged since round 1: `rust/`, `protocol/v1/`, the Kotlin `session` and `crypto` packages, `web-extension/src/session/` and `client-machine.ts`. The round 1 results for the SPAKE2 profile, password transform, reconnect and record protection therefore still hold. The guessing table of round 1 no longer needs its "no restart" assumption, except for a restart of the phone, which the contract now states.

**Observations, not counted as findings:**
- `docs/user/privacy.mdx` names the size of messages but not their type. The contract names both. A user is therefore not told that a listener can recognise the moment a code is sent. Possible words: "and the size and kind of each message, so also when a code is sent".
- Clearing the app's data also clears the budget. It needs the phone's user and removes the paired computers and the identity too.
- The contract gap of round 1 about `active_activation_pending` is closed for the code comment in `web-extension/src/pairing/activation.ts`; the behaviour is the same.

## Runs

| Run | Result |
|---|---|
| Kotlin pairing, session and sharing tests and `BackupRulesTest`, in an isolated copy of the commit | 625 repository tests passed |
| My restart test in the same copy | Passed on the second run. The first failed in its own setup: Stop also turns the sharing setting off, and the test had not turned it on again. |
| TypeScript pairing, session and trust tests | 331 passed, 1 skipped |
| Rust `veles-crypto` with `conformance` | 28 passed, 1 ignored |

A first Kotlin run in the shared worktree succeeded, but another Gradle run replaced its result files. I do not use it as evidence.

## 3. Not reviewed

I declined no part. Not checked, and why:
- Real phones, real Bluetooth, a real process kill and a real reboot: no device use in this review. The new process and the other boot are simulated in tests.
- `BOOT_COUNT` on real phones, and power loss during a write.
- Actual memory erasure in the JVM and the JavaScript engine, and timing on real hardware.
- Whether the packaged WASM and Android libraries match the Rust source: not rebuilt or compared for this purpose.
- The independent Python calculation of round 1 was not repeated, because the core and the fixtures did not change.
- The benchmark tools and their numbers, and the connector's search changes beyond their effect on reconnect authentication.

Verdict: 0 critical, 0 high, 0 medium, 0 low
