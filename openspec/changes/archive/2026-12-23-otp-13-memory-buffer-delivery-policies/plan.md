Planning: detailed

# OTP-13 Memory-Only OTP Buffer and Delivery Policies Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax. The change's apply phase chooses the executor; `brainstorm.md` records it.

**Goal:** Hold matched OTPs in a bounded, memory-only buffer on the phone and decide, immediately before each transfer, whether the delivery policy allows sending them.

**Architecture:** A new package `me.nagaev.veles.delivery` holds a process-singleton coordinator that owns the buffer, the sharing lifecycle and the transfer check. A composed `OtpMessageHandler` feeds it after the local handler. `SharingState` drives its lifecycle synchronously.

**Tech Stack:** Kotlin, coroutines, Hilt, DataStore (protobuf), JUnit 4, MockK, Robolectric, kotlinx-coroutines-test.

**Spec:** `proposal.md`, `design.md` (D1 to D9), `specs/*/spec.md` in this folder; RFC section `### OTP-13`; `protocol/docs/veles-v1.md` OTP2-REC-030 and OTP2-ENC-003.

## Global Constraints

- At most 5 events, at most 600 seconds, `SystemClock.elapsedRealtime()`; an event with under 1 000 ms left is expired; reported lifetime 1..600.
- Default policy `Unlocked only`; unknown, unreadable or unset means `Unlocked only`.
- No OTP code, merchant or amount in a log, file, preference, exception text or debug output.
- No Bluetooth API, encoding, session, queue or UI code. No new dependency or permission.
- Tests never sleep and never read a real clock; time is injected (`.agents/rules/repo-no-time-based-tests.md`).
- Debug code lives in `android/app/src/debug/java/me/nagaev/veles/debugprobe/` with actions under `me.nagaev.veles.debug.`.
- detekt: at most 8 constructor parameters, 140 columns, no `android.util.*` import outside `LogSink.kt`.
- Commits are `type(scope): description`. Commands below run from `android/`; paths are from the repository root.

Path shorthands: `MAIN` = `android/app/src/main/java/me/nagaev/veles`, `TEST` = `android/app/src/test/java/me/nagaev/veles`, `DEBUG` = `android/app/src/debug/java/me/nagaev/veles`, `TESTDEBUG` = `android/app/src/testDebug/java/me/nagaev/veles`.

## Review Focus

- A user template captures the amount `1e999999999`: rejected at once, no huge allocation (Task 1).
- Sharing turned off and on again quickly: old OTPs are gone and the old purge loop does not touch the new state (Task 4).
- The phone sleeps for an hour with events retained: a request right after the wake returns nothing (Task 4).
- The policy is changed or the phone locks while the settings read is suspended: the later phone state decides (Task 4).
- The settings file is unreadable during a request: treated as `Unlocked only`, the request does not crash (Tasks 3, 4).

## Dependencies and intermediate states

Tasks 1 to 4 add unused code: the app behaves as before. After Task 5 the coordinator follows the sharing state but receives nothing. Task 6 turns the feature on. Task 7 makes it observable on a device. Keep this order, so that real OTPs reach the buffer only once its limits, clearing and policies are in place.

---

### Task 1 (tasks.md 1.1): Event model and admission

**Files:**
- Create: `MAIN/delivery/OtpEvent.kt`
- Test: `TEST/delivery/OtpEventContentTest.kt`

**Interfaces:**
- Consumes: `OtpMessage`, `Otp`, `Money` from `MAIN/otp/handlers/OtpMessageHandler.kt`
- Produces: `OtpEventContent`, `OtpEvent`, `LiveOtpEvent` as in design D1; `OtpEventContent.Companion.from(message: OtpMessage): OtpEventContent?`

- [ ] **Step 1: Write the failing tests.** Helper `message(code = "123456", merchant = "Shop", amount = "100.50", currency = "THB")` builds an `OtpMessage` with `Otp(value = code, id = "ABCD")` and `BigDecimal(amount)`.

| Test | Assertion |
|---|---|
| `maps a matched message exactly` | code `123456`, merchant `Shop`, magnitude `10050uL`, scale `2`, currency `THB` |
| `code bounds are 1 to 16 bytes` | empty and 17 characters give null; 16 characters pass |
| `merchant bounds count utf8 bytes` | 64 ASCII letters pass, 65 give null; 21 Thai letters `ก` (63 bytes) pass, 22 (66 bytes) give null; empty passes |
| `control characters and broken surrogates are rejected` | merchants `"a\nb"`, `"a\u007Fb"`, `"a\uD800"` give null |
| `currency is three capital ascii letters` | `thb`, `TH`, `THBB`, `฿฿฿` give null |
| `amount bounds` | `-1`, `0.123456789` (scale 9) and `18446744073709551616` give null; `18446744073709551615` passes with `ULong.MAX_VALUE`, scale 0 |
| `negative scale is expanded` | `BigDecimal("1E+3")` gives magnitude `1000uL`, scale `0` |
| `extreme exponent is rejected` | `BigDecimal("1e999999999")` gives null |
| `text form is redacted` | `toString()` of the content, of an `OtpEvent` and of a `LiveOtpEvent` contains none of `123456`, `Shop`, `10050` |

- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*OtpEventContentTest'`. Expected: compilation fails, `OtpEventContent` is unresolved.
- [ ] **Step 3: Implement `OtpEvent.kt`.** Measure UTF-8 with a `CharsetEncoder` set to `CodingErrorAction.REPORT`. Check `precision().toLong() - scale() > 20` before any `setScale`; read the magnitude from `unscaledValue()` with `bitLength() <= 64`. Override `OtpEventContent.toString()` to return `OtpEventContent(redacted)`.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): add the desktop OTP event model`

### Task 2 (tasks.md 1.2): Buffer

**Files:**
- Create: `MAIN/delivery/OtpEventBuffer.kt`, `MAIN/delivery/DeliveryClock.kt`
- Test: `TEST/delivery/OtpEventBufferTest.kt`

**Interfaces:**
- Consumes: Task 1 types
- Produces: `interface DeliveryClock { fun elapsedMillis(): Long; fun epochSeconds(): Long }` with `object SystemDeliveryClock : DeliveryClock` (`SystemClock.elapsedRealtime()`, `System.currentTimeMillis() / 1000`)
- Produces, not thread-safe, all `internal`:
  - `class OtpEventBuffer(private val clock: DeliveryClock, private val newId: () -> String)`
  - `enum class OfferResult { ADDED, DUPLICATE, REJECTED }`
  - `fun offer(message: OtpMessage): OfferResult`, `fun live(): List<LiveOtpEvent>`, `fun live(id: String): LiveOtpEvent?`
  - `fun purge(): Int` (events left), `fun millisToNextExpiry(): Long?` (null when empty, otherwise the wait after which the oldest is expired, at least 1), `fun clear()`

- [ ] **Step 1: Write the failing tests** with a hand-advanced clock and ids `id1`, `id2`, and so on.

| Test | Assertion |
|---|---|
| `sixth event evicts the oldest` | six codes: `live()` has codes 2 to 6 in order; `live("id1")` is null |
| `lifetime is floored and bounded` | at receipt 600; after 1 ms 599; after 599 000 ms 1; after 599 001 ms `live()` is empty |
| `duplicate keeps id receipt time and expiry` | same message after 120 000 ms: `DUPLICATE`, one event, id `id1`, first receipt second, remaining 480 |
| `duplicate does not evict` | five events, then a repeat of the first: all five remain |
| `different reference is a different event` | same code with `Otp.id` `WXYZ`: `ADDED` |
| `same message after expiry is a new event` | after 600 000 ms: `ADDED`, id `id2`, remaining 600 |
| `rejected message changes nothing` | five events, then a 65-byte merchant: `REJECTED`, all five remain |
| `expired events are purged before eviction` | the first event at 0 ms and four more at 500 000 ms; a sixth message at 600 000 ms gives five live events, none evicted |
| `wall clock change has no effect` | moving only `epochSeconds` leaves the remaining lifetime unchanged |
| `one clock reading per operation` | a clock whose first read inside `live()` returns 599 000 ms after receipt and whose next read returns 599 001: `live()` holds one event with lifetime 1 |
| `next expiry and clear` | 599 001 at receipt; null after `clear()`; `purge()` returns 0 after expiry |

- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*OtpEventBufferTest'`. Expected: compilation fails.
- [ ] **Step 3: Implement.** Constants `MAX_EVENTS = 5`, `LIFETIME_MILLIS = 600_000L`, `MIN_REMAINING_MILLIS = 1_000L`. Keep a private entry `(event, source: OtpMessage, receivedAt)` in an `ArrayDeque`; the entry must not be a data class, because `OtpMessage` prints its OTP. Each operation reads `elapsedMillis()` once and uses that value for the liveness check and the lifetime, so an event at the boundary cannot report 0. `offer`, both `live` functions and `purge` remove expired entries first.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): add the memory-only OTP buffer`

### Task 3 (tasks.md 1.3): Policies, phone state and setting

**Files:**
- Create: `MAIN/delivery/DeliveryPolicy.kt` (policy, `PhoneState`, `PhoneStateSource`), `MAIN/delivery/AndroidPhoneStateSource.kt`
- Modify: `android/app/src/main/proto/settings.proto`, `MAIN/settings/SettingsRepository.kt`, `android/app/proguard-rules.pro`
- Test: `TEST/delivery/DeliveryPolicyTest.kt`, `TEST/delivery/AndroidPhoneStateSourceTest.kt`, `TEST/settings/SettingsRepositoryTest.kt`

**Interfaces:**
- Produces: `DeliveryPolicy.allows(state: PhoneState): Boolean`, `PhoneState`, `PhoneStateSource` as in design D1
- Produces: `class AndroidPhoneStateSource @Inject constructor(@ApplicationContext context: Context) : PhoneStateSource`
- Produces on `SettingsRepository`: `val deliveryPolicy: Flow<DeliveryPolicy>`, `suspend fun currentDeliveryPolicy(): DeliveryPolicy`, `suspend fun setDeliveryPolicy(policy: DeliveryPolicy)`

- [ ] **Step 1: Write the failing tests.**
  - `DeliveryPolicyTest`: all twelve policy and state combinations; allowed are exactly `UNLOCKED_ONLY` with (true, true), `DISPLAY_ON` with (true, false) and (true, true), and `ALWAYS` with all four.
  - `AndroidPhoneStateSourceTest` (Robolectric, sdk 33, MockK for `Context`, `PowerManager` and `KeyguardManager`): display on, no keyguard, not locked gives (true, true); keyguard locked only gives unlocked false; device locked only gives unlocked false; display off gives interactive false; a `RuntimeException` from a manager gives (false, false).
  - `SettingsRepositoryTest`: `delivery policy defaults to unlocked only`; `delivery policy persists` for all three values, read back by parsing the written file with `SettingsSerializer`; `unreadable settings mean unlocked only`; `unknown policy number means unlocked only` with a store holding `setDeliveryPolicyValue(99)`; `setting the policy keeps auto-copy`.
- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*DeliveryPolicyTest' --tests '*AndroidPhoneStateSourceTest' --tests '*SettingsRepositoryTest'`. Expected: compilation fails.
- [ ] **Step 3: Add to `settings.proto`:**

```proto
enum DeliveryPolicySetting {
  DELIVERY_POLICY_UNLOCKED_ONLY = 0;
  DELIVERY_POLICY_DISPLAY_ON = 1;
  DELIVERY_POLICY_ALWAYS = 2;
}

message VelesSettings {
  bool auto_copy_otp = 1;
  DeliveryPolicySetting delivery_policy = 2;
}
```

- [ ] **Step 4: Implement** the policy, the source and the repository members. Share one `dataStore.data` flow with the existing `IOException` fallback between `autoCopyEnabled` and `deliveryPolicy`; map `UNRECOGNIZED` to `UNLOCKED_ONLY`. In the source, `unlocked = !isKeyguardLocked && !isDeviceLocked`.
- [ ] **Step 5: Keep the settings fields in release builds.** Protobuf-javalite finds fields by their original names, R8 renames them, and no library rule prevents it. Add to `proguard-rules.pro`, with a one-line comment that says this:

```
-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }
```

- [ ] **Step 6: Run the Step 2 command.** Expected: PASS.
- [ ] **Step 7: Check the release build.** Run `./gradlew :app:assembleRelease`, then `grep -E ' (autoCopyOtp_|deliveryPolicy_) ->' app/build/outputs/mapping/release/mapping.txt`. R8 may leave out members that keep their name, so the expected output is either nothing or the same name on both sides. Any other name is a failure. Confirm the rule in `app/build/outputs/mapping/release/configuration.txt`.
- [ ] **Step 8: Commit** twice: `proguard-rules.pro` alone as `fix(android): keep stored settings readable in release builds`, then the rest as `feat(android): add the desktop delivery policies`

### Task 4 (tasks.md 1.4): Coordinator

**Files:**
- Create: `MAIN/delivery/DeliveryDecision.kt`, `MAIN/delivery/DesktopDeliveryCoordinator.kt`, `MAIN/delivery/di/DeliveryModule.kt`
- Test: `TEST/delivery/DesktopDeliveryCoordinatorTest.kt`

**Interfaces:**
- Consumes: Tasks 1 to 3; `VelesLog.d(tag, msg)`; `@ApplicationScope CoroutineScope`; `TrustEncoding.hex(ByteArray)`
- Produces: `DeliveryDecision` and `DesktopDeliveryCoordinator` as in design D1, with
  `@Singleton class DesktopDeliveryCoordinator @Inject constructor(settings: SettingsRepository, phone: PhoneStateSource, clock: DeliveryClock, @ApplicationScope scope: CoroutineScope, log: VelesLog)`
- Produces: `DeliveryModule` (`SingletonComponent`) providing `PhoneStateSource` from `AndroidPhoneStateSource` and `DeliveryClock` from `SystemDeliveryClock`

- [ ] **Step 1: Write the failing tests** with `runTest`: the scope is `backgroundScope`, the clock is `testScheduler.currentTime + sleepOffset`, the settings are a MockK `SettingsRepository`, the phone state is a mutable fake, and the log uses a recording `LogSink` with debug enabled. `advanceTimeBy(n)` does not run work due at exactly `n`, so call `runCurrent()` after it.

| Test | Assertion |
|---|---|
| `disabled drops offers and answers disabled` | offer before enabling, then enable: `bufferedCount()` 0; while disabled and locked, `recentEvents()` is `Disabled` |
| `eligible answer holds live events oldest first` | two offers: `Eligible` with both in order, stable ids across two calls, ids of 32 lowercase hex characters |
| `blocked then unlocked` | offer while locked: `Blocked(UNLOCKED_ONLY, state)`; unlock after 60 s: `Eligible`, remaining 540 |
| `locked after receipt is blocked` | offer unlocked, then lock: `Blocked` |
| `policy change applies to the next request` | locked, policy becomes `ALWAYS`: `Eligible` |
| `phone state is read after the policy` | the settings mock locks the phone while it is being read: `Blocked` |
| `eligible and empty is not blocked` | nothing offered, unlocked: `Eligible` with no events |
| `single reference` | `event(id)` gives one event; an unknown, evicted or expired id gives `Eligible` with none; locked gives `Blocked` |
| `disable clears before it returns` | disable, then enable at once: `bufferedCount()` 0 |
| `repeated enable keeps events` | `onSharingEnabledChanged(true)` twice: count unchanged |
| `purges without a request` | offer, advance 599 001 ms: the log has `purged retained=0` before any request, and no job is active in the scope |
| `purges within 30 seconds after sleep` | offer, add 3 600 000 ms to `sleepOffset`: `recentEvents()` is empty at once; in a second run without a request, the loop reports `retained=0` after 30 000 ms more |
| `an old loop does not disturb a new one` | offer, disable, enable, offer again: the new event is live until its own expiry and exactly one job is active |
| `a loop starts again after a request emptied the buffer` | offer, sleep past expiry, request (empty), let the loop end, offer again: exactly one job is active, and it purges the new event after 599 001 ms |
| `logs hold no message content` | after add, duplicate, reject, block and expiry, no recorded line contains the code, merchant, amount or reference |

- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*DesktopDeliveryCoordinatorTest'`. Expected: compilation fails.
- [ ] **Step 3: Implement** after design D4 to D6. The transfer check and the loop, whose order matters:

```kotlin
private suspend fun decide(select: OtpEventBuffer.() -> List<LiveOtpEvent>): DeliveryDecision {
    val policy = settings.currentDeliveryPolicy()
    val state = phone.current()
    return synchronized(lock) {
        buffer.purge()
        when {
            !enabled -> DeliveryDecision.Disabled
            !policy.allows(state) -> DeliveryDecision.Blocked(policy, state)
            else -> DeliveryDecision.Eligible(policy, state, buffer.select())
        }
    }
}

private suspend fun purgeLoop() {
    val job = currentCoroutineContext().job
    while (true) {
        val wait = synchronized(lock) {
            job.ensureActive() // a cancelled loop must not touch newer state
            buffer.purge()
            buffer.millisToNextExpiry().also { if (it == null) purgeJob = null }
        }
        if (wait == null) {
            log.d(TAG, "purged retained=0")
            return
        }
        delay(minOf(wait, MAX_PURGE_STEP_MILLIS)) // 30_000L
    }
}
```

Purging, deciding to end and resetting `purgeJob` share one lock section, so a request that empties the buffer in between cannot leave a finished loop recorded as running. Start the loop with `scope.launch` while holding the lock and only when `purgeJob` is null. Log after leaving the lock. Tag: `DesktopDelivery`. The id source is `SecureRandom`, 16 bytes, through `TrustEncoding.hex`.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): add the desktop delivery coordinator`

### Task 5 (tasks.md 2.1): Sharing lifecycle

**Files:**
- Modify: `MAIN/sharing/SharingState.kt`, `MAIN/VelesApplication.kt`
- Test: `TEST/sharing/SharingStateTest.kt`, `TEST/sharing/SharingServiceTest.kt`

**Interfaces:**
- Consumes: `DesktopDeliveryCoordinator.onSharingEnabledChanged(enabled: Boolean)`
- Produces: `fun SharingState.bind(context: Context, listener: (Boolean) -> Unit)`

- [ ] **Step 1: Write the failing tests.** In `SharingStateTest`, resetting the state and the listener after each test:
  - `bind reports the persisted value`: preference `enabled` true gives calls `[true]`
  - `every change is reported in order`: bind, then `setEnabled` true, false, true gives `[false, true, false, true]`
  - `load reports the stored value`: write the preference directly, call `load`: the last call has that value
  - `a later bind replaces the listener`: the first listener gets no further call

  In `SharingServiceTest`:
  - `stop reports disabled to the delivery listener`: the STOP action gives a last call of `false`
  - `bluetooth loss keeps sharing enabled`: after `onGattState(SharingAvailability.BluetoothOff)` no `false` call was made
- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*SharingStateTest' --tests '*SharingServiceTest'`. Expected: compilation fails, `bind` is unresolved.
- [ ] **Step 3: Implement** design D4: one lock around `bind`, `load` and `setEnabled`; preference, then flow, then listener. In `VelesApplication`, inject the coordinator and call `SharingState.bind(this, deliveryCoordinator::onSharingEnabledChanged)` in `onCreate` after `super.onCreate()`.
- [ ] **Step 4: Run the Step 2 command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): clear the OTP buffer when sharing is disabled`

### Task 6 (tasks.md 2.2): Handler integration

**Files:**
- Create: `MAIN/delivery/DeliveringOtpMessageHandler.kt`
- Modify: `MAIN/delivery/di/DeliveryModule.kt`, `MAIN/otp/NotificationListenerEntryPoint.kt:20`, `MAIN/otp/NotificationListener.kt:72-75`
- Test: `TEST/delivery/DeliveringOtpMessageHandlerTest.kt`

**Interfaces:**
- Consumes: `OtpMessageHandler`, `UserNotifierOtpMessageHandler`, `DesktopDeliveryCoordinator`, `HandlerChainReloader(configs, notifier)`
- Produces: `class DeliveringOtpMessageHandler(local: OtpMessageHandler, desktop: OtpMessageHandler, log: VelesLog) : OtpMessageHandler`
- Produces: the entry point method `fun otpMessageHandler(): OtpMessageHandler`, replacing `userNotifierOtpMessageHandler()`; `DeliveryModule` provides it as a singleton

- [ ] **Step 1: Write the failing tests.**
  - `local runs before desktop`: recorded order `[local, desktop]` with the same message
  - `a desktop failure is contained`: desktop throws `IllegalStateException("123456")`; the call returns, local got the message, and the one log line contains `IllegalStateException` but not `123456`
  - `a local failure propagates as before`: local throws; the exception reaches the caller and desktop is not called
  - `a matched notification is accepted when desktop fails`: `RegexMessageHandler` with the UOB Thailand regexes from `BankHandlerDatabase.SeedCallback` and a failing desktop returns `ACCEPTED` with the `OtpMessage`
  - `a matched notification reaches the buffer`: the same handler with a real coordinator, sharing enabled, policy `ALWAYS`: `recentEvents()` holds code `123456` and merchant `Test Shop` for the text `Your OTP is ABCD-123456 for payment of THB100.50 at Test Shop expiring in 5 min`
- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*DeliveringOtpMessageHandlerTest'`. Expected: compilation fails.
- [ ] **Step 3: Implement** the handler after design D7 (suppress detekt `TooGenericExceptionCaught` with a reason, as `HandlerChainReloader` does), the provider, and the entry-point change.
- [ ] **Step 4: Run** `./gradlew :app:testDebugUnitTest --tests 'me.nagaev.veles.delivery.*' --tests 'me.nagaev.veles.otp.*'` and `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest`. Expected: PASS and a successful build.
- [ ] **Step 5: Commit** `feat(android): offer matched OTPs to the desktop delivery buffer`

### Task 7 (tasks.md 2.3): Debug commands

**Files:**
- Create: `DEBUG/debugprobe/DeliveryDebugReceiver.kt`
- Modify: `android/app/src/debug/AndroidManifest.xml`
- Test: `TESTDEBUG/debugprobe/DeliveryCommandsTest.kt`

**Interfaces:**
- Consumes: `DesktopDeliveryCoordinator.recentEvents()`, `bufferedCount()`; `SettingsRepository.setDeliveryPolicy`, `currentDeliveryPolicy`; `PROBE_TAG`
- Produces: `internal class DeliveryCommands(coordinator: DesktopDeliveryCoordinator, settings: SettingsRepository, result: (String) -> Unit)` with `suspend fun status()` and `suspend fun setPolicy(name: String?)`
- Produces: actions `me.nagaev.veles.debug.DELIVERY_STATUS` and `me.nagaev.veles.debug.DELIVERY_POLICY` (string extra `policy`)

- [ ] **Step 1: Write the failing tests.** Exact results:
  - eligible: `delivery eligible policy=always interactive=true unlocked=false buffered=2 events=<8 hex>:540,<8 hex>:600`, in the coordinator's order, oldest first
  - eligible and empty: the same with `buffered=0 events=`
  - blocked: `delivery blocked policy=unlocked_only interactive=true unlocked=false buffered=1`
  - disabled: `delivery disabled buffered=0`
  - `setPolicy("display_on")`: `delivery policy=display_on`, and the repository holds it
  - `setPolicy(null)` and `setPolicy("ALWAYS ")`: `delivery policy refused`, setting unchanged
  - no result contains the code, merchant or amount of a buffered event
- [ ] **Step 2: Run** `./gradlew :app:testDebugUnitTest --tests '*DeliveryCommandsTest'`. Expected: compilation fails.
- [ ] **Step 3: Implement** the commands and the receiver. Follow `ProbeReceiver`: `goAsync()`, an IO coroutine, `pending::setResultData`, one `VelesLog` line with `PROBE_TAG`, dependencies through a Hilt entry point. Declare it like `ProbeReceiver`: exported with `android:permission="android.permission.DUMP"` and the two actions.
- [ ] **Step 4: Run the Step 2 command, then** `./gradlew :app:assembleRelease :app:releaseHookGuard`. Expected: PASS; the guard reports no debug hook.
- [ ] **Step 5: Commit** `test(android): add debug commands for desktop delivery state`

### Task 8 (tasks.md 3.1): Documentation

**Files:**
- Modify: `docs/android.md`, `docs/rfcs/2026-08-21-otp-external-devices.md`

- [ ] **Step 1: Update `docs/android.md`.** In "Core Flow", show the composed handler: local notification first, then the desktop delivery coordinator. Add a short section "Desktop delivery buffer" with the limits, the clear conditions, the three policies, the check before each transfer, the fact that nothing is sent yet, and the two debug commands with one `adb shell am broadcast -n me.nagaev.veles.debug/me.nagaev.veles.debugprobe.DeliveryDebugReceiver -a <action>` example. Add a `delivery/` row to the package table.
- [ ] **Step 2: Add to the RFC's Status section**, after the last dated entry and before "This RFC is the canonical":

> Amended on 2026-12-23 (owner decision, given in the OTP-13 task thread; not a GitHub approval): OTP-13 may
> integrate real `OtpMessage` data before Gate B is accepted. The waiver covers OTP-13 only, which holds
> OTPs in phone memory and sends nothing. Gate B stays `OPEN` in `docs/gate-b/matrix.json`, and its
> acceptance is still required before OTP-14 sends a real OTP.

- [ ] **Step 3: Run** from the repository root `python3 docs/checks/check_site.py --root .` and `python3 -m unittest discover -s docs/checks -p 'test_*.py'`. Expected: no error, all tests pass.
- [ ] **Step 4: Commit** `docs(android): describe the desktop delivery buffer`

### Task 9 (tasks.md 4.1): Checks

- [ ] **Step 1: Run** from the repository root `node .agents/harness/verify-gate/cli.mjs run turn-end`, then from `android/` `./gradlew testDebugUnitTest detekt lintDebug :app:releaseHookGuard`. Expected: every check passes. Fix what fails, and never weaken a check or add a baseline entry.

### Task 10 (tasks.md 4.2): Device run

Use the NE2215 for the policy cases, because it has a lock screen; the OnePlus 6T has its lock screen disabled, which suits the reboot case. Load the `homepc` skill first. Drive the phone with the bound device tools, and use `adb` for install, broadcasts, posting, logs and scans.

- [ ] **Step 1: Install.** The debug builds on the two phones have different signers and neither key is on this machine, so do not replace `me.nagaev.veles.debug`. Build the fixture variant, which is the separate package `me.nagaev.veles.otp23`: `./gradlew --init-script <keys>/fixture-signing.gradle :app:assembleDebug`. The key folder exists only in the main checkout, `/home/dev/repos/veles-android/android/config/android_keys/`, while the script expects it under `android/config/android_keys/`: create that folder in the worktree and link the two key files inside it for the build (the ignore rule covers a folder, not a link to one), check that `git status` stays clean, and remove the links and the folder only after the build of Step 4. Never commit, copy or regenerate a key. If the package is already installed, compare certificate fingerprints before `adb install -r`; on a mismatch stop and ask. The adb link is slow, so install in the background.
- [ ] **Step 2: Prepare.** Note the current listener access, the `RECEIVE_SENSITIVE_NOTIFICATIONS` app-op and the delivery policy, so they can be restored. Allow the listener of the fixture package only, leave the other Veles build off, and set the app-op to `allow`, because Android 15 otherwise hides OTP text. Start sharing from the Home card. Prepare both phones this way. Post with `adb shell "cmd notification post -t Bank <tag> '<text>'"`, with the outer quotes so the text stays one argument, using the Task 6 text with a new six-digit code each time.
- [ ] **Step 3: Run the scenarios** and keep each status line with its time:

| Scenario | Expected |
|---|---|
| One OTP, unlocked, default policy | eligible, one event of about 600 s; the local Veles notification appears |
| Display on, lock screen showing, default policy | blocked, `interactive=true unlocked=false buffered=1`; then `display_on` is eligible |
| Display off | `display_on` is blocked, `always` is eligible |
| Unlock within ten minutes, default policy | eligible, same id prefix, smaller lifetime |
| Six different OTPs | `buffered=5` |
| Wait past ten minutes | eligible, `buffered=0`; the log shows `purged retained=0` before the status command |
| Stop sharing with events retained, start again | `disabled buffered=0`, then `buffered=0` |
| Bluetooth off with events retained | `buffered` unchanged |
| Kill the process: `adb shell run-as me.nagaev.veles.otp23 kill -9 <pid>` | policy `always` and `buffered=1` before; after the restart `eligible policy=always`, `buffered=0`; a new OTP is retained |
| Reboot the OnePlus 6T with an event retained | `buffered=1` before; afterwards not `disabled`, `buffered=0` |
| Release build on either phone, turn auto-copy on, restart the app | see Step 4; auto-copy is still on |

- [ ] **Step 4: Check the settings file in a minified build.** The debug build cannot show the R8 problem. Write a temporary Gradle init script outside the repository, modelled on `fixture-signing.gradle`, that gives the `release` build type the suffix `.otp13rel` and the fixture signing config, and build `:app:assembleRelease` with it. Install the result, the separate package `me.nagaev.veles.otp13rel`; it is a local test build, never published, and the production package name and keys are not used. Turn auto-copy on in the Home screen, force-stop, reopen: it is still on and the app did not crash. This uses the same file and the same keep rule as the policy, which has no release screen yet. Uninstall only `me.nagaev.veles.otp13rel` afterwards.
- [ ] **Step 5: Scan.** For each posted code and the merchant, search the app's data directory (`run-as me.nagaev.veles.otp23 grep -r -a -l <value> .`) and the log of the app's process ids. Expected: no hit. The Test screen stores its own input, so do not use it for this run.
- [ ] **Step 6: Restore** the noted settings and Bluetooth, stop sharing, withdraw the fixture package's listener access, and record phone, Android version, commit and results for the pull request. If a phone cannot be reached, ask as `task-run` Park says; never report the scenario as tested.

## After the archive step

The archive creates `openspec/specs/otp-delivery-buffer/spec.md` and `openspec/specs/otp-delivery-policy/spec.md`. On the same branch, before the pull request is ready:

- create `docs/dev/specs/otp-delivery-buffer.mdx` and `docs/dev/specs/otp-delivery-policy.mdx` in the form of `docs/dev/specs/peer-revocation.mdx`, titled "OTP delivery buffer" and "OTP delivery policy";
- add both to `docs.json` in a new group "OTP delivery" after "Pairing and trust";
- fill the `Purpose` of both main specs from the capability lines in `proposal.md`;
- `git add` the files, run `python3 docs/checks/check_site.py --root .` (expected: no finding for them), and commit `docs(docs): publish the OTP delivery capability pages`.
