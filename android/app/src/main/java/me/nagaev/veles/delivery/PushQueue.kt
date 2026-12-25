package me.nagaev.veles.delivery

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

internal const val PUSH_ACK_TIMEOUT_MILLIS = 10_000L
internal const val PUSH_MAX_RETRANSMITS = 3
internal const val PUSH_QUEUE_MAX = 16

/**
 * The event ids one computer still has to receive (OTP2-REC-033). At most one is unanswered; the
 * others wait in order. It holds no event content.
 */
internal class PushQueue(private val clock: () -> Long) {
    private val lock = Any()
    private val waiting = ArrayDeque<String>()
    private var unanswered: String? = null
    private var sends = 0
    private var sentAt = 0L
    private var closed = false
    private val idleState = MutableStateFlow(true)

    /** False while a push waits for its acknowledgement. */
    val idle: StateFlow<Boolean> = idleState.asStateFlow()

    /** False when the queue is full or closed. */
    fun add(id: String): Boolean = synchronized(lock) {
        when {
            closed -> false
            id == unanswered || id in waiting -> true
            waiting.size + (if (unanswered == null) 0 else 1) >= PUSH_QUEUE_MAX -> false
            else -> waiting.add(id)
        }
    }

    /** The id to send now, or null. */
    fun due(): String? = synchronized(lock) {
        val current = unanswered
        when {
            closed -> null
            current == null -> waiting.firstOrNull()
            expired() && sends <= PUSH_MAX_RETRANSMITS -> current
            else -> null
        }
    }

    /** Returns the number of sends of [id] so far; 0 after [close]. */
    fun sent(id: String): Int = synchronized(lock) {
        if (closed) return 0
        if (id == unanswered) {
            sends++
        } else {
            waiting.remove(id)
            unanswered = id
            sends = 1
        }
        sentAt = clock()
        idleState.value = false
        sends
    }

    /** Removes and returns the unanswered id when every retransmission stayed unanswered. */
    fun giveUp(): String? = synchronized(lock) {
        val current = unanswered
        if (current == null || sends <= PUSH_MAX_RETRANSMITS || !expired()) return null
        release()
        current
    }

    fun drop(id: String) {
        settle(id)
    }

    /** True when [id] was the unanswered push; a waiting id is removed too. */
    fun settle(id: String): Boolean = synchronized(lock) {
        if (id != unanswered) {
            waiting.remove(id)
            return false
        }
        release()
        true
    }

    fun close() {
        synchronized(lock) {
            closed = true
            waiting.clear()
            release()
        }
    }

    private fun expired(): Boolean = clock() - sentAt >= PUSH_ACK_TIMEOUT_MILLIS

    private fun release() {
        unanswered = null
        sends = 0
        idleState.value = true
    }
}
