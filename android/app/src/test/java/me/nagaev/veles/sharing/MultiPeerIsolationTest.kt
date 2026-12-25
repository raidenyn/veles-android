package me.nagaev.veles.sharing

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.session.P256
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.TestClient
import me.nagaev.veles.session.openPhoneRecord
import me.nagaev.veles.trust.TrustEncoding
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Two computers connected to one session host share no session state. */
@OptIn(ExperimentalCoroutinesApi::class)
internal class MultiPeerIsolationTest : SessionHostFixture() {
    private val a = computer(1)
    private val b = computer(2)
    private val genA = ConnectionGeneration("aa", 1)
    private val genB = ConnectionGeneration("bb", 2)

    private fun computer(number: Byte) = TestClient(
        installationId = ByteArray(16) { number },
        ephemeral = P256.generate(),
        nonce = ByteArray(16) { number },
    )

    /** A host that serves [clients] in the order of the generation serials, all authenticated. */
    private fun TestScope.connected(vararg clients: TestClient): SessionHost {
        val host = host { gen -> engine(clients[gen.serial.toInt() - 1]) }
        authenticate(host, genA, clients[0])
        authenticate(host, genB, clients[1])
        return host
    }

    private suspend fun pushTo(index: Int) = sender(index).send { listOf(push(ByteArray(40) { 7 })) }

    private fun TestClient.body(record: ByteArray, sequence: ULong) = openPhoneRecord(record, sequence).body

    @Test
    fun `two computers get one event under their own keys and numbers`() = runTest {
        connected(a, b)
        assertTrue(pushTo(0))
        assertTrue(pushTo(0))
        assertTrue(pushTo(0))
        assertTrue(pushTo(1))

        val toA = wire.of(genA).last()
        val toB = wire.of(genB).last()
        assertFalse(toA.contentEquals(toB))
        assertArrayEquals(a.body(toA, 3uL), b.body(toB, 1uL))
        assertThrows(Exception::class.java) { a.openPhoneRecord(toB, 1uL) }
    }

    @Test
    fun `a record of one session is refused in the other`() = runTest {
        val host = connected(a, b)
        val heartbeat = a.record(RecordType.APP_HEARTBEAT.wire, 1uL)

        host.onRecord(genB, heartbeat.copyOf()) { }
        runCurrent()
        host.onRecord(genA, heartbeat) { }
        runCurrent()

        assertEquals(listOf(genB), wire.closed)
        assertEquals(listOf(sessionId(1)), events.closed)
        assertTrue(pushTo(0))
    }

    @Test
    fun `a refused send ends only its own session`() = runTest {
        connected(a, b)
        wire.refuse = genA

        assertFalse(pushTo(0))
        assertTrue(pushTo(1))

        assertEquals(listOf(genA), wire.closed)
        assertEquals(listOf(sessionId(0)), events.closed)
        assertEquals(RecordType.PUSH_EVENT.wire, b.openPhoneRecord(wire.of(genB).last(), 1uL).type)
    }

    @Test
    fun `closing one peer keeps the other`() = runTest {
        val host = connected(a, b)
        assertTrue(pushTo(1))

        host.closePeer(TrustEncoding.hex(a.installationId))

        assertTrue(pushTo(1))
        assertEquals(RecordType.PUSH_EVENT.wire, b.openPhoneRecord(wire.of(genB).last(), 2uL).type)
        assertEquals(listOf(genA), wire.closed)
        assertEquals(listOf(genB), host.openFullSessions())
    }

    @Test
    fun `a computer that connects again gets a new session`() = runTest {
        val again = TestClient(a.identity, a.installationId, P256.generate(), ByteArray(16) { 3 })
        val host = connected(a, b, again)
        assertTrue(pushTo(0))
        assertTrue(pushTo(1))
        host.onDisconnected(genA)
        runCurrent()

        val genAgain = ConnectionGeneration("aa", 3)
        authenticate(host, genAgain, again)
        assertTrue(pushTo(2))
        assertTrue(pushTo(1))

        assertNotEquals(sessionId(0), sessionId(2))
        assertEquals(RecordType.PUSH_EVENT.wire, again.openPhoneRecord(wire.of(genAgain).last(), 1uL).type)
        assertEquals(RecordType.PUSH_EVENT.wire, b.openPhoneRecord(wire.of(genB).last(), 2uL).type)
    }
}
