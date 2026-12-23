package me.nagaev.veles.sharing

import java.util.concurrent.atomic.AtomicBoolean

/** Idempotent transfer of one GATT ingress slot from the callback to the record's owner. */
internal class BoundedAdmission(
    private val id: String,
    private val budget: IngressBudget,
) : RecordAdmission {
    private val released = AtomicBoolean(false)

    override fun release() {
        if (released.compareAndSet(false, true)) budget.release(id)
    }
}

/**
 * Owns every copy of a callback value that waits for the main looper, so closing the server can
 * erase what the looper will never process. The copy is made under the same lock that [close]
 * takes: no copy exists that [close] cannot see. The lock order is this registry, then the budget.
 */
internal class PendingIngress(private val budget: IngressBudget) {
    /** A waiting copy. [tracked] entries are reported by [close]. */
    class Entry internal constructor(
        val id: String,
        val bytes: ByteArray,
        val tracked: Boolean,
        val admission: RecordAdmission,
    )

    data class Discarded(val id: String, val size: Int)

    sealed interface Admission {
        data class Accepted(val entry: Entry) : Admission
        data object OverLimit : Admission
        data object Closed : Admission
    }

    private val waiting = LinkedHashSet<Entry>()
    private var closed = false

    /** Copies [value] under one ingress slot, or copies nothing. */
    @Synchronized
    fun admit(id: String, value: ByteArray, tracked: Boolean): Admission = when {
        closed -> Admission.Closed
        !budget.acquire(id) -> Admission.OverLimit
        else -> {
            val entry = Entry(id, value.copyOf(), tracked, BoundedAdmission(id, budget))
            waiting.add(entry)
            Admission.Accepted(entry)
        }
    }

    /** Hands [entry] to its processor once; from then on the processor erases the bytes. */
    @Synchronized
    fun take(entry: Entry): Boolean = waiting.remove(entry)

    /** Erases every waiting copy, frees its slot and closes the budget. Returns the tracked ones. */
    @Synchronized
    fun close(): List<Discarded> {
        closed = true
        val discarded = mutableListOf<Discarded>()
        waiting.forEach { entry ->
            if (entry.tracked) discarded.add(Discarded(entry.id, entry.bytes.size))
            entry.bytes.fill(0)
            entry.admission.release()
        }
        waiting.clear()
        budget.close()
        return discarded
    }
}
