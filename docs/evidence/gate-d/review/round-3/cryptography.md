# Cryptographic review, round 3

**Reviewed commit:** `66294bb712b7d42d66365f6d931e15d37caefc3a`, compared with `ebc45f5602e8cf626f18e34613cacf34657e6a4a`.

**Result:** the earlier findings stay fixed, and the fixes in this area work. There is one new low finding: a sentence in the contract does not match the code. It does not weaken the guess limit.

## 1. Earlier findings

My round 2 had no findings and left none open.

| Item | Verdict | Evidence |
|---|---|---|
| CRYPTO-01, guess budget reset by a restart of sharing | `fixed` | `PairingAdmission.kt`, `PairingBudgetStore.kt` and `PairingModule.kt` did not change. Their tests passed again. |
| CRYPTO-02, record type and length are visible | `fixed` (documented, by the owner's decision) | `protocol/docs/veles-v1.md`, section 7.1, did not change. |
| Round 2 observation: the privacy page named only the size of messages | `fixed` | `docs/user/privacy.mdx` now says "the size and kind of each message, so also when a code is sent, but not the code". This agrees with the plaintext record header. |

## 2. Fixes checked

**An expired window is cleared before a new one opens (4f4aebe3): correct.**
- `PairingWindow.closeExpired` runs the clearing under the window lock, so no window can open in between.
- No deadlock found. The lock order is control, window, admission, and `PairingAdmission` never reads the window.
- The rolling limit of 5 attempts in 300 s is not cleared.

**An overdue window is erased when the screen turns on (e449fe24): correct.**
- `PairingEndpoint.onWake` acts only on an expired window. A replaced window is protected by its generation. An open window stays open.
- If a wake and the deadline job run together, the worst result I found is a second UI refresh.
- The receiver is not exported and is unregistered with the service.
- Every access still checks the deadline, so an overdue code could not be used before this fix either.

**The tests detect the faults.** In a scratch copy I moved the clearing out of the lock and disabled the wake handling. Three tests then failed, as they should:
- `PairingWindowTest.no_new_window_opens_while_an_expired_one_is_cleared`
- `SessionHostRoutingTest.a_wake_after_deep_sleep_erases_the_window_at_once`
- `SharingServiceTest.screenOnAfterTheDeadlineEndsAWindowThatNothingRead`

## 3. New findings

### R3-CRYPTO-01 (low): the contract says that single charges are kept, but the code keeps all or none

- **Place:** `protocol/docs/veles-v1.md`, OTP2-CRY-008 (text from 67aa8af9), and `PairingBudgetStore.load`.
- **Contract:** without a readable boot count, "saved attempts whose time is not after the current elapsed time are kept until they age out". This reads as a rule for each attempt.
- **Code:** the saved times are kept only when none of them is in the future. One future time drops all of them.
- **Scenario:** attempts are saved at 100 s and 400 s. The phone restarts, cannot read its boot count, and pairing is tried at 200 s. The contract keeps the attempt from 100 s. The code keeps none. A probe test confirmed this: expected `[100]`, got `[]`.
- **Effect:** no weaker guess limit. A future time proves that the phone restarted, and a restart is allowed to clear the budget. The risk is a wrong implementation or conformance test based on the text.
- **Suggested fix:** change the text only: "the saved attempts are kept until they age out, unless one of them is later than the current elapsed time; then all are dropped". A test with mixed times would hold the rule.

## 4. Runs

| Run | Result |
|---|---|
| Kotlin pairing, session routing, sharing service, pairing control and backup rule tests, in an isolated copy | 233 repository tests passed; my added probe failed, as described in R3-CRYPTO-01 |
| The same copy with both Android fixes undone, three test classes | 3 of 65 failed, the three named above |
| Protocol checks (`node --test protocol`) | 181 passed |

## 5. Not reviewed

- Real phones: deep sleep, the real screen-on and unlock broadcasts, a real restart, and `BOOT_COUNT`. No device was used. The wake fix has only simulated evidence.
- The Rust and TypeScript pairing tests were not run again. `rust/`, the Kotlin `session` and `crypto` packages, and `web-extension/src/pairing`, `src/session` and `src/connector` did not change since round 2.
- The installer, host, supply-chain and extension history or clipboard changes belong to other parts.

Verdict: 0 critical, 0 high, 0 medium, 1 low
