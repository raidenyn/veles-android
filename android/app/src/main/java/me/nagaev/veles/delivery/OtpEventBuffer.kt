package me.nagaev.veles.delivery

import me.nagaev.veles.otp.handlers.OtpMessage

internal const val MAX_EVENTS = 5
internal const val LIFETIME_MILLIS = 600_000L

/** Under one whole second left counts as expired: the protocol forbids a delivered lifetime of 0. */
private const val MIN_REMAINING_MILLIS = 1_000L

internal enum class OfferResult { ADDED, DUPLICATE, REJECTED }

/** When a held event arrived and ends, in [DeliveryClock.elapsedMillis], with a short id and no content. */
internal data class BufferedEventTime(val idPrefix: String, val receivedAtMillis: Long, val expiresAtMillis: Long)

/** Bounded prefix: enough to tell events apart, never a full reference. */
internal const val ID_PREFIX_CHARS = 8

/**
 * At most five events for at most ten minutes, in memory only. Not thread-safe: the coordinator
 * owns it and locks. Each operation reads the clock once and removes expired entries first.
 * [lifetimeMillis] is asked once for a new event, so a debug build can shorten it for later ones.
 */
internal class OtpEventBuffer(
    private val clock: DeliveryClock,
    private val lifetimeMillis: () -> Long = { LIFETIME_MILLIS },
    private val newId: () -> String,
) {
    /** Deliberately not a data class: [source] would print its OTP. */
    private class Entry(val event: OtpEvent, val source: OtpMessage, val receivedAt: Long, val lifetime: Long) {
        fun remaining(now: Long): Long = lifetime - (now - receivedAt)
    }

    private val entries = ArrayDeque<Entry>()

    fun offer(message: OtpMessage): OfferResult {
        val now = purgeNow()
        val content = OtpEventContent.from(message) ?: return OfferResult.REJECTED
        if (entries.any { it.source.sameCode(message) }) return OfferResult.DUPLICATE
        if (entries.size >= MAX_EVENTS) entries.removeFirst()
        val lifetime = lifetimeMillis().coerceIn(MIN_REMAINING_MILLIS, LIFETIME_MILLIS)
        entries.addLast(Entry(OtpEvent(newId(), clock.epochSeconds(), content), message, now, lifetime))
        return OfferResult.ADDED
    }

    /** Oldest first. */
    fun live(): List<LiveOtpEvent> {
        val now = purgeNow()
        return entries.map { it.live(now) }
    }

    fun live(id: String): LiveOtpEvent? {
        val now = purgeNow()
        return entries.firstOrNull { it.event.id == id }?.live(now)
    }

    fun newestId(): String? = entries.lastOrNull()?.event?.id

    /** Oldest first. */
    fun times(): List<BufferedEventTime> {
        purgeNow()
        return entries.map { BufferedEventTime(it.event.id.take(ID_PREFIX_CHARS), it.receivedAt, it.receivedAt + it.lifetime) }
    }

    /** Returns the number of events left. */
    fun purge(): Int {
        purgeNow()
        return entries.size
    }

    /** The wait after which the next event is expired, at least 1; null when empty. */
    fun millisToNextExpiry(): Long? {
        val now = purgeNow()
        return entries.minOfOrNull { it.remaining(now) }?.let { (it - MIN_REMAINING_MILLIS + 1).coerceAtLeast(1) }
    }

    fun clear() = entries.clear()

    private fun Entry.live(now: Long) = LiveOtpEvent(event, (remaining(now) / 1_000).toInt())

    private fun purgeNow(): Long {
        val now = clock.elapsedMillis()
        entries.removeAll { it.remaining(now) < MIN_REMAINING_MILLIS }
        return now
    }
}
