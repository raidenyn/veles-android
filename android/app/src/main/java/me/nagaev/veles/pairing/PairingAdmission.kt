package me.nagaev.veles.pairing

import android.os.SystemClock
import java.util.concurrent.atomic.AtomicLong

/** One admitted GATT generation, unique per connection for the process lifetime. */
typealias ConnId = Long

/** The source of [ConnId]s: one counter for the process, because the admission outlives a server. */
object ConnectionSerials {
    private val last = AtomicLong()

    fun next(): Long = last.incrementAndGet()
}

/** The answer to one admission question; neither branch carries a reason on the wire. */
sealed interface Decision {
    data object Allow : Decision

    data object Reject : Decision
}

/** What a pairing connection wants the host to do next. */
sealed interface Outgoing {
    /** One pre-auth frame to enqueue before anything else in the list. */
    class Frame(val bytes: ByteArray) : Outgoing

    /** Flush the send queue and close the generation. */
    data object Disconnect : Outgoing
}

/**
 * Phone pairing admission (OTP2-CRY-008, sec-spake-attempts).
 *
 * Every budget lives here so no connection object can reset one by being replaced.
 * Mutating calls share one lock, which makes [chargeAttempt] atomic with respect to
 * concurrent attempts: a charge either happens once or is refused, and nothing can
 * refund it. Reconnect traffic never reaches this object (the host routes only
 * `0x01`-`0x05` frames here), so the pairing budgets cannot be spent by a reconnect
 * handshake.
 *
 * There is one instance for the process. The rolling budget of charged attempts is also kept in
 * [log], so that it holds when the process ends; the other budgets protect against load, not
 * guesses, and live in memory only.
 *
 * The rolling deques are pruned on every use and capped at one entry past their
 * ceiling, so a flood inside one rolling window cannot grow them without bound. The
 * per-`pairing_id` counter and the per-connection `pA` counter are dropped when the window
 * closes: a closed id can never be charged again and connection ids are one-shot.
 */
class PairingAdmission(
    val limits: PairingLimits = PairingLimits(),
    private val clock: () -> Long = SystemClock::elapsedRealtime,
    private val log: AttemptLog = NoAttemptLog,
) {
    private val lock = Any()
    private val attempts = HashMap<PairingKey, Int>()
    private val rollingAttempts = ArrayDeque<Long>()
    private val paConnections = HashMap<ConnId, Int>()
    private val rollingPa = ArrayDeque<Long>()
    private val malformedConnections = LinkedHashMap<ConnId, Long>()
    private val requests = ArrayDeque<Long>()
    private var operations = 0
    private var loaded = false

    /**
     * Admits one `pairing_request`. Every request counts, including the ones refused
     * here: the budget is spent at ingress so a flood cannot be free. The malformed
     * connection budget blocks further requests once the rolling ceiling is reached;
     * both are consulted before the `pA` budgets.
     *
     * [conn] is part of the API shape so a caller cannot ask anonymously; the
     * per-connection budget lives in [paAllowed], and every request counts regardless.
     */
    @Suppress("UnusedParameter")
    fun requestAllowed(conn: ConnId): Decision = synchronized(lock) {
        val now = clock()
        prune(requests, now - limits.requestRollingIntervalMillis, limits.requestRollingMax)
        pruneMalformed(now)
        if (requests.size <= limits.requestRollingMax) requests.addLast(now)
        when {
            requests.size > limits.requestRollingMax -> Decision.Reject
            malformedConnections.size >= limits.malformedConnectionsRollingMax -> Decision.Reject
            else -> Decision.Allow
        }
    }

    /** Admits one fresh `pA`: at most one per connection and the rolling ceiling. */
    fun paAllowed(conn: ConnId): Decision = synchronized(lock) {
        val now = clock()
        prune(rollingPa, now - limits.freshPaRollingIntervalMillis, limits.freshPaRollingMax)
        val granted = paConnections[conn] ?: 0
        if (granted >= limits.freshPaPerConnection || rollingPa.size >= limits.freshPaRollingMax) {
            return Decision.Reject
        }
        paConnections[conn] = granted + 1
        rollingPa.addLast(now)
        Decision.Allow
    }

    /**
     * Consumes one attempt for [pairingId] atomically; a refusal changes nothing and
     * there is no refund path (cancel, disconnect, deadline and confirmation failure
     * all keep a consumed attempt consumed). The per-id ceiling is evaluated before the
     * rolling one, so an over-limit attempt is attributed to the id that exhausted it.
     * The charge is stored before the answer is [Decision.Allow]; when it cannot be
     * stored the attempt is refused.
     */
    fun chargeAttempt(pairingId: ByteArray): Decision = synchronized(lock) {
        val now = clock()
        loadOnce(now)
        prune(rollingAttempts, now - limits.rollingAttemptsIntervalMillis, limits.rollingAttemptsMax)
        val key = PairingKey.of(pairingId)
        val consumed = attempts[key] ?: 0
        when {
            consumed >= limits.attemptsPerPairingId -> Decision.Reject
            rollingAttempts.size >= limits.rollingAttemptsMax -> Decision.Reject
            !stored(now) -> Decision.Reject
            else -> {
                attempts[key] = consumed + 1
                Decision.Allow
            }
        }
    }

    private fun loadOnce(now: Long) {
        if (loaded) return
        rollingAttempts.addAll(log.load(now))
        loaded = true
    }

    /** Adds a charge at [now] to the rolling budget, and takes it back when it cannot be stored. */
    private fun stored(now: Long): Boolean {
        rollingAttempts.addLast(now)
        val saved = log.save(rollingAttempts.toList())
        if (!saved) rollingAttempts.removeLast()
        return saved
    }

    /**
     * Records one malformed or invalid-point pairing connection. Connections are keyed by
     * their generation id, so repeated bad frames on one connection cost one entry: the
     * ceiling counts connections, not frames.
     */
    fun malformed(conn: ConnId) = synchronized(lock) {
        val now = clock()
        pruneMalformed(now)
        if (malformedConnections.size <= limits.malformedConnectionsRollingMax) malformedConnections[conn] = now
    }

    /** Takes the single SPAKE2 in-flight slot; false means another execution holds it. */
    fun beginOp(): Boolean = synchronized(lock) {
        if (operations >= limits.spakeOperationsInFlight) return false
        operations++
        true
    }

    /** Releases the in-flight slot; a machine releases exactly the slot it took. */
    fun endOp() = synchronized(lock) {
        if (operations > 0) operations--
    }

    /**
     * Drops the per-window counters when the window closes (one-use code consumed or cancel).
     * A closed `pairing_id` can never be charged again and every connection id is one-shot, so
     * both maps would otherwise hold one dead entry per window/connection for the process
     * lifetime. The rolling deques stay: their budgets span windows.
     */
    fun onWindowClosed() = synchronized(lock) {
        attempts.clear()
        paConnections.clear()
    }

    /** Test observation of the non-refundable consumption rule. */
    internal fun attemptsChargedForTest(pairingId: ByteArray): Int = synchronized(lock) {
        attempts[PairingKey.of(pairingId)] ?: 0
    }

    /** Test observation of the single in-flight slot. */
    internal fun operationsInFlightForTest(): Int = synchronized(lock) { operations }

    /** Test observation of the malformed-connection budget. */
    internal fun malformedConnectionsForTest(): Int = synchronized(lock) { malformedConnections.size }

    /**
     * Drops entries at or before [cutoff] and keeps one entry past the ceiling so the
     * over-limit comparison stays exact without letting a flood grow the deque.
     */
    private fun pruneMalformed(now: Long) {
        val cutoff = now - limits.malformedRollingIntervalMillis
        val entries = malformedConnections.entries.iterator()
        while (entries.hasNext()) {
            if (entries.next().value <= cutoff) entries.remove()
        }
    }

    private fun prune(deque: ArrayDeque<Long>, cutoff: Long, ceiling: Int) {
        while (deque.isNotEmpty() && deque.first() <= cutoff) deque.removeFirst()
        if (deque.size > ceiling) deque.removeFirst()
    }

    /** Byte-array map key with value equality and a bounded textual form. */
    private class PairingKey private constructor(private val hex: String) {
        override fun equals(other: Any?): Boolean = other is PairingKey && other.hex == hex

        override fun hashCode(): Int = hex.hashCode()

        companion object {
            fun of(bytes: ByteArray): PairingKey = PairingKey(
                bytes.joinToString("") { (it.toInt() and BYTE_MASK).toString(HEX_RADIX).padStart(2, '0') },
            )
        }
    }

    private companion object {
        const val BYTE_MASK = 0xFF
        const val HEX_RADIX = 16
    }
}
