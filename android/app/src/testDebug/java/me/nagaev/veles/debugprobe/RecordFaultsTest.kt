package me.nagaev.veles.debugprobe

import me.nagaev.veles.sharing.ConnectionGeneration
import me.nagaev.veles.sharing.ConnectionListener
import me.nagaev.veles.sharing.RecordAdmission
import me.nagaev.veles.sharing.SessionTransport
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val RECORD_SIZE = 64
private const val HEARTBEAT = 0x0002
private const val PULL_REQUEST = 0x0200
private const val PUSH_EVENT = 0x0203
private const val EVENT_ACK = 0x0204
private const val TO_CLIENT = 2
private const val TO_PHONE = 1

private val GEN = ConnectionGeneration("AA:BB", 1)

private fun record(type: Int, direction: Int) = ByteArray(RECORD_SIZE) { 7 }.also {
    it[0] = 1
    it[1] = 1
    it[2] = direction.toByte()
    it[3] = (type shr Byte.SIZE_BITS).toByte()
    it[4] = type.toByte()
}

private fun push() = record(PUSH_EVENT, TO_CLIENT)

private fun ack() = record(EVENT_ACK, TO_PHONE)

private class SentRecords : SessionTransport {
    val sent = mutableListOf<ByteArray>()

    override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean = sent.add(bytes)

    override fun close(gen: ConnectionGeneration) = Unit
}

private class ReceivedRecords : ConnectionListener {
    val received = mutableListOf<ByteArray>()

    override fun onConnected(gen: ConnectionGeneration) = Unit

    override fun onRecord(gen: ConnectionGeneration, bytes: ByteArray, admission: RecordAdmission) {
        received.add(bytes)
    }

    override fun onDisconnected(gen: ConnectionGeneration) = Unit

    override fun onSendComplete(gen: ConnectionGeneration, token: Long, ok: Boolean) = Unit
}

class RecordFaultsTest {
    private val lines = mutableListOf<String>()
    private val faults = RecordFaults(lines::add)
    private val out = SentRecords()
    private val transport = faults.transport(out)
    private val inbound = ReceivedRecords()
    private val listener = faults.listener(inbound)
    private var released = 0
    private val admission = RecordAdmission { released++ }

    @Test
    fun dropsOnePush() {
        assertTrue(faults.arm("push"))

        assertTrue(transport.send(GEN, record(HEARTBEAT, TO_CLIENT), null))
        assertTrue(transport.send(GEN, push(), null))
        assertTrue(transport.send(GEN, push(), null))

        assertEquals(2, out.sent.size)
    }

    @Test
    fun dropsOneAcknowledgement() {
        assertTrue(faults.arm("ack"))
        val request = record(PULL_REQUEST, TO_PHONE)
        val dropped = ack()

        listener.onRecord(GEN, request, admission)
        listener.onRecord(GEN, dropped, admission)

        assertEquals(listOf(request), inbound.received)
        assertArrayEquals(ByteArray(RECORD_SIZE), dropped)
        assertEquals(1, released)

        listener.onRecord(GEN, ack(), admission)
        assertEquals(2, inbound.received.size)
    }

    @Test
    fun handshakeAndShortFramesPass() {
        faults.arm("push")
        val short = push().copyOf(RECORD_HEADER_BYTES - 1)
        val handshake = push().also { it[1] = 6 }

        transport.send(GEN, short, null)
        transport.send(GEN, handshake, null)

        assertEquals(2, out.sent.size)
    }

    @Test
    fun anUnknownArgumentArmsNothing() {
        assertFalse(faults.arm("x"))
        assertFalse(faults.arm(null))

        transport.send(GEN, push(), null)

        assertEquals(1, out.sent.size)
        assertEquals(emptyList<String>(), lines)
    }

    @Test
    fun logsOneLineWhenArmedAndOneWhenDropped() {
        faults.arm("push")
        transport.send(GEN, push(), null)

        assertEquals(listOf("record fault armed=push", "record fault dropped=push"), lines)
    }
}
