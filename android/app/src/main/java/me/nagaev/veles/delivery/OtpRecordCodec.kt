package me.nagaev.veles.delivery

import java.nio.ByteBuffer

private const val MAX_EVENTS = 5
private const val INSTALLATION_ID_BYTES = 16
private const val EVENT_ID_BYTES = 16
private const val HEX_RADIX = 16
private const val INTERACTIVE_BIT = 0x01
private const val UNLOCKED_BIT = 0x02
private const val ELIGIBLE_BIT = 0x04
private const val RESPONSE_TO_PULL_BIT = 0x08

/**
 * The bodies of `pull_events`, `push_event` and `phone_policy_state` (OTP2-REC-030, 031). Bounds are
 * guaranteed by [OtpEventContent] and the coordinator; no failure message carries event content.
 */
internal object OtpRecordCodec {
    fun pullEvents(installationId: ByteArray, events: List<LiveOtpEvent>): ByteArray {
        require(installationId.size == INSTALLATION_ID_BYTES) { "installation id is 16 bytes" }
        require(events.size <= MAX_EVENTS) { "at most $MAX_EVENTS events" }
        val encoded = events.map { event(installationId, it) }
        val body = ByteBuffer.allocate(1 + encoded.sumOf { it.size }).put(events.size.toByte())
        for (event in encoded) {
            body.put(event)
            event.fill(0)
        }
        return body.array()
    }

    /** One event, without a count: the body of `push_event`. */
    fun pushEvent(installationId: ByteArray, event: LiveOtpEvent): ByteArray {
        require(installationId.size == INSTALLATION_ID_BYTES) { "installation id is 16 bytes" }
        return event(installationId, event)
    }

    /** An unsolicited `phone_policy_state`, so bit3 (response to a pull) is always clear. */
    fun policyNotice(policy: DeliveryPolicy, state: PhoneState): ByteArray {
        val eligible = if (policy.allows(state)) ELIGIBLE_BIT else 0
        return byteArrayOf(policy.ordinal.toByte(), (stateFlags(state) or eligible).toByte())
    }

    /** Only for a state that [policy] refuses, so bit2 (eligible) is always clear. */
    fun blockedReport(policy: DeliveryPolicy, state: PhoneState): ByteArray {
        require(!policy.allows(state)) { "the state is eligible" }
        return byteArrayOf(policy.ordinal.toByte(), (stateFlags(state) or RESPONSE_TO_PULL_BIT).toByte())
    }

    private fun stateFlags(state: PhoneState): Int {
        var flags = 0
        if (state.interactive) flags = flags or INTERACTIVE_BIT
        if (state.unlocked) flags = flags or UNLOCKED_BIT
        return flags
    }

    private fun event(installationId: ByteArray, live: LiveOtpEvent): ByteArray {
        val content = live.event.content
        val code = content.code.toByteArray()
        val merchant = content.merchant.toByteArray()
        val currency = content.currency.toByteArray(Charsets.US_ASCII)
        val size = INSTALLATION_ID_BYTES + EVENT_ID_BYTES + Long.SIZE_BYTES + Int.SIZE_BYTES +
            Short.SIZE_BYTES + code.size + Short.SIZE_BYTES + merchant.size + Long.SIZE_BYTES + 1 + currency.size
        return ByteBuffer.allocate(size)
            .put(installationId)
            .put(idBytes(live.event.id))
            .putLong(live.event.receiptEpochSeconds)
            .putInt(live.remainingLifetimeSeconds)
            .putShort(code.size.toShort())
            .put(code)
            .putShort(merchant.size.toShort())
            .put(merchant)
            .putLong(content.amountMagnitude.toLong())
            .put(content.amountScale.toByte())
            .put(currency)
            .array()
            .also { code.fill(0) }
            .also { merchant.fill(0) }
    }

    private fun idBytes(id: String): ByteArray {
        require(id.length == EVENT_ID_BYTES * 2) { "event id is 32 hex characters" }
        return ByteArray(EVENT_ID_BYTES) { id.substring(it * 2, it * 2 + 2).toInt(HEX_RADIX).toByte() }
    }
}
