@file:Suppress("MagicNumber") // Frozen wire offsets and resource limits: OTP2-GAT-001..013.

package me.nagaev.veles.sharing

/**
 * Byte transport only. No OTP, identity, authentication or application acknowledgement semantics.
 *
 * Fragment budget (OTP2-GAT-010, profile revision 2), identical in both directions: a frame is a
 * 4-byte header plus payload and may never exceed `min(mtu - 3, 512)` bytes, the ATT maximum attribute
 * value. Every non-final fragment carries exactly `attributeBudget - 4` payload bytes, the final one
 * exactly what remains. [attributeBudget] is the only place that formula is written.
 */
@Suppress("TooManyFunctions") // Includes an opt-in diagnostic snapshot of queue refusal causes.
internal class GattTransport(private val clock: () -> Long) {
    data class Received(val record: ByteArray? = null, val disconnect: Boolean = false, val diagnostic: String = "unknown")
    private class Partial(val id: Int, val total: Int, var touched: Long) {
        val bytes = ByteArray(total)
        var used = 0
        var index = 0
    }
    private class Peer {
        var mtu = 0
        val partials = mutableMapOf<Int, Partial>()
        val conflicts = ArrayDeque<Long>()
        val queue = ArrayDeque<ByteArray>()
        var offset = 0
        var index = 0
        var transaction = FIRST_TRANSACTION_ID
        var awaiting = false
        var sentAt = 0L
        var sentBytes = 0
    }
    private val peers = mutableMapOf<String, Peer>()

    companion object {
        const val MIN_MTU = 185
        const val MAX_MTU = 517
        const val ATT_OVERHEAD = 3
        const val ATTRIBUTE_VALUE_MAX = 512
        const val HEADER = 4

        // Resource limits, each named as in `protocol/v1/limits.json`.
        const val MAX_CLIENTS = 8
        const val MAX_INCOMPLETE_PER_PEER = 2
        const val MAX_REASSEMBLY_BYTES_PER_PEER = 8_192
        const val MAX_INCOMPLETE_GLOBAL = 16
        const val MAX_REASSEMBLY_BYTES_GLOBAL = 65_536
        const val MAX_QUEUE_MESSAGES_PER_PEER = 16
        const val MAX_QUEUE_BYTES_PER_PEER = 16_384
        const val MAX_QUEUE_MESSAGES_GLOBAL = 128
        const val MAX_QUEUE_BYTES_GLOBAL = 131_072
        const val PARTIAL_TIMEOUT_MS = 5_000L
        const val MAX_FRAGMENT_INDEX = 127
        const val MAX_RECORD_BYTES = 4_096
        const val FIRST_TRANSACTION_ID = 1
        private const val MAX_TRANSACTION_ID = 255

        /** Largest fragment frame (header + payload) allowed on a link negotiating [mtu]. */
        fun attributeBudget(mtu: Int): Int = minOf(mtu - ATT_OVERHEAD, ATTRIBUTE_VALUE_MAX)

        /** Payload carried by every non-final fragment on a link negotiating [mtu]. */
        fun payloadBudget(mtu: Int): Int = attributeBudget(mtu) - HEADER
    }

    @Synchronized fun connect(id: String, occupied: Int = 0): Boolean {
        if (id in peers) return false
        if (peers.size + occupied >= MAX_CLIENTS) return false
        peers[id] = Peer()
        return true
    }

    @Synchronized fun setMtu(id: String, mtu: Int): Boolean {
        if (mtu !in MIN_MTU..MAX_MTU) {
            disconnect(id)
            return false
        }
        val peer = peers[id] ?: return false
        if (peer.mtu != 0 && peer.mtu != mtu) {
            disconnect(id)
            return false
        }
        peer.mtu = mtu
        return true
    }

    @Synchronized fun disconnect(id: String) {
        peers.remove(id)?.let { peer ->
            peer.partials.values.forEach { it.bytes.fill(0) }
            peer.queue.forEach { it.fill(0) }
        }
    }

    @Synchronized fun clear() = peers.keys.toList().forEach(::disconnect)

    @Synchronized fun expire(): List<String> {
        val stalled = mutableListOf<String>()
        peers.forEach { (id, peer) ->
            expirePartials(peer)
            if (peer.awaiting && clock() - peer.sentAt >= PARTIAL_TIMEOUT_MS) stalled.add(id)
        }
        stalled.forEach(::disconnect)
        return stalled
    }

    @Suppress("ReturnCount") // Parser rejects invalid input before allocation/copy.
    @Synchronized
    fun receive(id: String, frame: ByteArray): Received {
        val peer = peers[id] ?: return Received(diagnostic = "unknown_peer")
        if (peer.mtu == 0) return Received(diagnostic = "missing_mtu")
        if (frame.size !in HEADER..attributeBudget(peer.mtu)) return reject(peer, "invalid_frame_size")
        val index = frame[0].toInt() and 127
        val final = frame[0].toInt() and 128 != 0
        val transaction = frame[1].toInt() and 255
        val length = ((frame[2].toInt() and 255) shl 8) or (frame[3].toInt() and 255)
        if (transaction == 0) return reject(peer, "invalid_transaction")
        peers.values.forEach(::expirePartials)
        if (index == 0) openPartial(id, peer, transaction, length)?.let { return it }
        val partial = peer.partials[transaction] ?: return Received(diagnostic = "missing_partial")
        val size = frame.size - HEADER
        val ordered = partial.id == transaction && partial.index == index && (index == 0 || length == 0)
        val remaining = partial.total - partial.used
        val validSize = validPayload(final, size, remaining, payloadBudget(peer.mtu), index)
        if (!ordered || !validSize) {
            return reject(peer, if (!ordered) "invalid_order" else "invalid_payload_size")
        }
        frame.copyInto(partial.bytes, partial.used, HEADER)
        partial.used += size
        partial.index++
        partial.touched = clock()
        if (!final) return Received(diagnostic = "partial")
        peer.partials.remove(transaction)
        return Received(record = partial.bytes, diagnostic = "complete")
    }

    /** Opens the partial of an index 0 frame; a result is the refusal that ends [receive]. */
    private fun openPartial(id: String, peer: Peer, transaction: Int, length: Int): Received? {
        if (transaction in peer.partials) return conflict(id, peer, transaction)
        if (length !in 1..MAX_RECORD_BYTES) return reject(peer, "invalid_length")
        if (!canAllocate(peer, length)) return Received(diagnostic = "allocation_limit")
        peer.partials[transaction] = Partial(transaction, length, clock())
        return null
    }

    private fun validPayload(
        final: Boolean,
        size: Int,
        remaining: Int,
        budget: Int,
        index: Int,
    ): Boolean = if (final) size == remaining else size == budget && index < MAX_FRAGMENT_INDEX && size <= remaining

    private fun canAllocate(peer: Peer, length: Int): Boolean = peer.partials.size < MAX_INCOMPLETE_PER_PEER &&
        peer.partials.values.sumOf { it.total } + length <= MAX_REASSEMBLY_BYTES_PER_PEER &&
        peers.values.sumOf { it.partials.size } < MAX_INCOMPLETE_GLOBAL &&
        peers.values.sumOf { p -> p.partials.values.sumOf { it.total } } + length <= MAX_REASSEMBLY_BYTES_GLOBAL

    private fun expirePartials(peer: Peer) {
        val expired = peer.partials.filterValues { clock() - it.touched >= PARTIAL_TIMEOUT_MS }.keys
        expired.toList().forEach { peer.partials.remove(it)?.bytes?.fill(0) }
    }

    /**
     * Conflict rule (OTP2-GAT-011): a start for an id that is already live erases that partial
     * (zeroing its bytes, which releases its peer and global budget since both are derived from
     * live partials) and is itself rejected, so a live prefix can never be completed by a foreign
     * suffix. Later nonzero continuations find no partial and are ignored; a fresh index 0 may
     * start. A second conflicting start inside the rolling 60 s window disconnects the peer.
     */
    private fun conflict(id: String, peer: Peer, transaction: Int): Received {
        peer.partials.remove(transaction)?.bytes?.fill(0)
        while (peer.conflicts.firstOrNull()?.let { clock() - it >= 60000 } == true) {
            peer.conflicts.removeFirst()
        }
        peer.conflicts.addLast(clock())
        val disconnect = peer.conflicts.size >= 2
        if (disconnect) disconnect(id)
        return Received(disconnect = disconnect, diagnostic = "conflict")
    }

    @Suppress("ReturnCount") // Independent per-peer and global ceilings.
    @Synchronized
    fun enqueue(id: String, record: ByteArray): Boolean {
        val peer = peers[id] ?: return false
        if (peer.mtu == 0 || record.size !in 1..MAX_RECORD_BYTES) return false
        if (peer.queue.size >= MAX_QUEUE_MESSAGES_PER_PEER) return false
        if (peer.queue.sumOf { it.size } + record.size > MAX_QUEUE_BYTES_PER_PEER) return false
        if (peers.values.sumOf { it.queue.size } >= MAX_QUEUE_MESSAGES_GLOBAL ||
            peers.values.sumOf { p -> p.queue.sumOf { it.size } } + record.size > MAX_QUEUE_BYTES_GLOBAL
        ) {
            return false
        }
        peer.queue.addLast(record.copyOf())
        return true
    }

    /** Snapshot for opt-in debug evidence, called immediately after an enqueue refusal. */
    @Suppress("ReturnCount") // Report the first independently enforced limit.
    @Synchronized
    fun enqueueRefusalReason(id: String, recordSize: Int): String {
        val peer = peers[id] ?: return "unknown_peer"
        if (peer.mtu == 0) return "missing_mtu"
        if (recordSize !in 1..MAX_RECORD_BYTES) return "invalid_record_size"
        if (peer.queue.size >= MAX_QUEUE_MESSAGES_PER_PEER) return "peer_count_limit"
        if (peer.queue.sumOf { it.size } + recordSize > MAX_QUEUE_BYTES_PER_PEER) return "peer_byte_limit"
        if (peers.values.sumOf { it.queue.size } >= MAX_QUEUE_MESSAGES_GLOBAL) return "global_count_limit"
        val globalBytes = peers.values.sumOf { p -> p.queue.sumOf { it.size } }
        if (globalBytes + recordSize > MAX_QUEUE_BYTES_GLOBAL) return "global_byte_limit"
        return "unknown"
    }

    @Synchronized fun nextFragment(id: String): ByteArray? {
        val peer = peers[id] ?: return null
        val record = peer.queue.firstOrNull() ?: return null
        if (peer.awaiting) return null
        val count = minOf(payloadBudget(peer.mtu), record.size - peer.offset)
        val final = peer.offset + count == record.size
        val total = if (peer.index == 0) record.size else 0
        val header = byteArrayOf(
            (peer.index or if (final) 128 else 0).toByte(),
            peer.transaction.toByte(),
            (total shr 8).toByte(),
            total.toByte(),
        )
        peer.awaiting = true
        peer.sentAt = clock()
        peer.sentBytes = count
        return header + record.copyOfRange(peer.offset, peer.offset + count)
    }

    /**
     * Acknowledges the fragment returned by [nextFragment]. True only when that fragment was the
     * last of its record, so the adapter can map the record's completion token without
     * duplicating the fragment arithmetic (design D4 "send completion").
     */
    @Synchronized fun notificationComplete(id: String, success: Boolean): Boolean {
        val peer = peers[id] ?: return false
        if (!success) {
            disconnect(id)
            return false
        }
        if (!peer.awaiting) return false
        peer.awaiting = false
        peer.offset += peer.sentBytes
        peer.index++
        val lastFragment = peer.offset == peer.queue.first().size
        if (lastFragment) {
            peer.queue.removeFirst().fill(0)
            peer.offset = 0
            peer.index = 0
            peer.transaction = peer.transaction % MAX_TRANSACTION_ID + FIRST_TRANSACTION_ID
        }
        return lastFragment
    }

    private fun reject(peer: Peer, diagnostic: String): Received {
        peer.partials.values.forEach { it.bytes.fill(0) }
        peer.partials.clear()
        return Received(diagnostic = diagnostic)
    }
}
