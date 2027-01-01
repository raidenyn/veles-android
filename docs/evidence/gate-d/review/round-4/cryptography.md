# Cryptographic review, round 4

**Reviewed commit:** `23f520e55579203b5c90bae92cac68efbef02ca6`, compared with `66294bb712b7d42d66365f6d931e15d37caefc3a`.

**Result:** the round 3 finding is fixed. There are no new findings.

## 1. Round 3 finding

| Item | Verdict | Evidence |
|---|---|---|
| R3-CRYPTO-01, the contract described kept charges one by one, the code keeps all or none | `fixed` | `protocol/docs/veles-v1.md`, OTP2-CRY-008 (commit 3a4b173f), compared with `PairingBudgetStore.load` |

The new text agrees with each branch of `load` for a valid record:

| Boot count at the save / now | Saved times | Code | Contract |
|---|---|---|---|
| both known, different | any | none kept | a restart of the phone clears the budget |
| one or both missing | none after now | all kept | kept until they age out |
| one or both missing | at least one after now | none kept | the whole saved record is discarded |

- The text now also covers a boot count that was missing at the save, which the old text left out. The tests `unknownBoot` and `savedWithoutABootCount_countsWhenNotInTheFuture` in `PairingBudgetStoreTest` cover both directions.
- In the round 3 scenario (saved at 100 s and 400 s, now 200 s, no boot count) the text and the code both keep nothing.
- The guess limit is not weaker: a saved time in the future shows that the phone restarted, and a restart may clear the budget.

Observation, not a finding: no repository test uses mixed times (one past, one future). My round 3 probe confirmed that behaviour, and `PairingBudgetStore.kt` has not changed since.

## 2. Design D6: approval as the commit point

Accepted, as a design. An answer in flight cannot be recalled, and one more question would only move the same gap. The remaining exposure is one write of a code that was still valid at the approval, and the end time still limits it. I judged the design text only. The extension code belongs to the privacy part.

## 3. New findings

None. These commits do not change `rust/`, the Android production code, the protocol fixtures, or `web-extension/src/pairing`, `src/session` and `src/connector`.

## 4. Runs

- `node --test protocol`: 181 passed, 0 failed.

## 5. Not reviewed

- The Kotlin, Rust and TypeScript pairing tests were not run again, because their production code did not change. The Kotlin comparison is by reading, plus the round 3 probe.
- Real phones: a real restart and `BOOT_COUNT`. No device was used.
- The code of the installer, host and extension clipboard commits, and the changed notification test, belong to other parts.

Verdict: 0 critical, 0 high, 0 medium, 0 low
