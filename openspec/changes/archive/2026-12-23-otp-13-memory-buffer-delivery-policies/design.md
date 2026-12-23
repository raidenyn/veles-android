## Context

`NotificationListener` runs each notification through a chain of `RegexMessageHandler`s. A match calls one
`OtpMessageHandler`, today `UserNotifierOtpMessageHandler`, which launches the auto-copy and the local
notification on the application scope. `SharingService` runs the protected transport, and `SharingState`
holds the persisted "enabled" choice. In release builds no handler answers a pull; in debug builds synthetic
fixtures do. This change adds the domain between the two sides. The decisions and constraints are in
`brainstorm.md`; the frozen event bounds are OTP2-REC-030 and OTP2-ENC-003 in `protocol/docs/veles-v1.md`.

## Goals / Non-Goals

**Goals:** the acceptance criteria of RFC `### OTP-13`; an interface that OTP-14 and OTP-15 can use without
re-deciding expiry, policy or lifecycle.

**Non-Goals:** record encoding, sessions, queues, acknowledgements, fan-out, UI, and changes to local
notification behaviour. The Gate B debug fixture keeps answering debug pulls.

## Decisions

### D1: Components and interfaces

All in `me.nagaev.veles.delivery`:

```kotlin
enum class DeliveryPolicy { UNLOCKED_ONLY, DISPLAY_ON, ALWAYS; fun allows(state: PhoneState): Boolean }
data class PhoneState(val interactive: Boolean, val unlocked: Boolean)
fun interface PhoneStateSource { fun current(): PhoneState }
interface DeliveryClock { fun elapsedMillis(): Long; fun epochSeconds(): Long }

data class OtpEventContent(val code: String, val merchant: String,
    val amountMagnitude: ULong, val amountScale: Int, val currency: String)
data class OtpEvent(val id: String, val receiptEpochSeconds: Long, val content: OtpEventContent)
data class LiveOtpEvent(val event: OtpEvent, val remainingLifetimeSeconds: Int)   // 1..600

sealed interface DeliveryDecision {
    data object Disabled : DeliveryDecision
    data class Blocked(val policy: DeliveryPolicy, val state: PhoneState) : DeliveryDecision
    data class Eligible(val policy: DeliveryPolicy, val state: PhoneState,
        val events: List<LiveOtpEvent>) : DeliveryDecision
}

class DesktopDeliveryCoordinator : OtpMessageHandler {
    fun onSharingEnabledChanged(enabled: Boolean)
    override fun onOtpMessageReceived(message: OtpMessage)
    suspend fun recentEvents(): DeliveryDecision          // a pull; events oldest first
    suspend fun event(id: String): DeliveryDecision       // one queued reference: 0 or 1 event
    fun bufferedCount(): Int                              // purges first; diagnostics only
}
```

`id` is 32 lowercase hex characters for 16 random bytes, the same form the trust store uses for ids. The
phone installation id is constant per phone, so the encoder adds it (OTP-14). `OtpEventContent.toString()`
returns a fixed redacted text; the types that contain it inherit that, so an accidental log or exception
message shows no OTP, merchant or amount.

### D2: Admission

`OtpEventContent.from(message: OtpMessage): OtpEventContent?` returns null when any field is outside the
frozen bounds: code 1..16 and merchant 0..64 bytes of valid UTF-8 without U+0000..U+001F or U+007F,
currency exactly three `A`-`Z`, amount not negative, scale 0..8, magnitude in unsigned 64 bits. A negative
`BigDecimal` scale is expanded to scale 0, but only after `precision - scale` is checked to be at most 20
digits, so a text such as `1e999999999` cannot allocate a huge number. Nothing is truncated or rounded.

### D3: Buffer

`OtpEventBuffer` is a plain class without locking; the coordinator owns it. An entry holds the event, the
original `OtpMessage` as the equality key, and the elapsed time of receipt. On offer it purges, returns
`DUPLICATE` when an equal message is live (id, receipt time and expiry unchanged), evicts the oldest entry
when five are live, then adds. An entry is live while `600_000 - (now - received) >= 1_000` milliseconds;
the reported lifetime is the floor in seconds. A copy handed out in a decision is for the immediate transfer
only: callers must ask again for every transfer and must not keep it.

### D4: Lifecycle and locking

- `SharingState` gets `bind(context, listener)`. Under one lock it loads the persisted value, stores the one
  listener (a later bind replaces it) and calls it with the value. `load` and `setEnabled` use the same lock
  and call the listener after updating the flow, so calls arrive in order and none is lost.
- `VelesApplication.onCreate` binds the coordinator, before any service callback.
- `onSharingEnabledChanged(false)` clears the buffer and cancels the purge loop. A repeated `true`, as every
  service restart sends, changes nothing.
- While disabled, an offer is dropped and a request returns `Disabled`.
- One coordinator lock guards the enabled flag, the buffer and the purge job. Only memory operations run
  under it: no settings read, no `PowerManager` or `KeyguardManager` call, no logging.

### D5: Check before a transfer

A request does, in this order: read the policy from the settings (suspends), read the phone state, and only
then take the lock to check "enabled", purge and copy the live events. Nothing suspends after the phone state
is read, so policy, state and expiry are all evaluated at delivery time. `Disabled` wins over `Blocked`.
`Blocked` carries what the protocol's `phone_policy_state` needs and changes nothing in the buffer.

`AndroidPhoneStateSource` reads `PowerManager.isInteractive`, `KeyguardManager.isKeyguardLocked` and
`isDeviceLocked`. A `RuntimeException` from them counts as not interactive and locked.

### D6: Purge loop

When an offer finds no running loop, the coordinator starts one on the application scope. It waits for the
time to the oldest expiry, but at most 30 seconds, then purges under the lock and ends when the buffer is
empty. Coroutine delays stop in deep sleep, so after a wake the loop purges within 30 seconds of awake time;
every request, blocked ones included, and every offer purges at once. In one lock section the loop checks that it was not cancelled,
purges, and when the buffer is empty records that no loop is running. An old loop therefore cannot disturb a
newer one, and a request that empties the buffer cannot leave a finished loop recorded as running.

### D7: Isolation from the local path

`DeliveringOtpMessageHandler(local, desktop, log)` calls `local` first and then `desktop` inside a
`catch (Exception)` that logs only the exception's class name. An exception of `local` propagates exactly as
today. `NotificationListenerEntryPoint` exposes this composed `OtpMessageHandler` instead of the local one.
The coordinator work on the notification thread is one short in-memory critical section, after the local
work was started.

### D8: Policy storage

`VelesSettings` gains `DeliveryPolicySetting delivery_policy = 2` with `UNLOCKED_ONLY` as the zero value, so
existing files read as the default. An unknown number and an `IOException` map to `UNLOCKED_ONLY`.

Protobuf-javalite looks up message fields by their original names. R8 renames them and no library ships a keep
rule, as the mapping of an earlier release build shows (`autoCopyOtp_ -> e`). Reading or writing the settings
would throw in a release build, which already affects auto-copy. `proguard-rules.pro` therefore keeps the
fields of every generated message.

### D9: Diagnostics

Log lines go through `VelesLog` (debug builds only) and hold an outcome, counts and a reason, never message
fields. Debug builds add `DeliveryDebugReceiver` in `debugprobe/`, exported but limited to the shell by
`android.permission.DUMP`, with `me.nagaev.veles.debug.DELIVERY_STATUS` and `...DELIVERY_POLICY`
(extra `policy`: `unlocked_only`, `display_on`, `always`). The status prints the decision, policy, phone
state, buffered count and, when eligible, id prefixes with remaining seconds. The package path and action
prefix are already covered by `releaseHookGuard`.

## Risks / Trade-offs

- [Dropped references are not wiped; JVM strings cannot be zeroed] → references are dropped at once and
  nothing is persisted; the RFC excludes a compromised phone from its threat model.
- [During deep sleep an expired OTP stays in RAM] → no code can read it then; the next read or the loop
  removes it, and it is never delivered.
- [The buffer fills in release builds although nothing consumes it yet] → only while the user has enabled
  sharing, within the same limits; accepted by the owner's waiver.
- [A re-sent identical OTP keeps the first expiry] → it can never live longer than ten minutes; a new code or
  reference makes a new event.
- [The phone may lock between the check and the radio send] → the window is one record; OTP-15 rechecks per
  queued event through `event(id)`.

## Migration Plan

None. The settings field is additive; a rollback ignores it.

## Open Questions

None.
