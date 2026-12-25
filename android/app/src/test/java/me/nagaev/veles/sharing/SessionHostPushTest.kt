package me.nagaev.veles.sharing

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.session.ApplicationHandler
import me.nagaev.veles.session.LocalRecordState
import me.nagaev.veles.session.PhoneSessionEngine
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.RemovalHandler
import me.nagaev.veles.session.RemovalOperations
import me.nagaev.veles.session.SessionEvents
import me.nagaev.veles.session.TestClient
import me.nagaev.veles.session.UnpromptedApplication
import me.nagaev.veles.session.openPhoneRecord
import me.nagaev.veles.trust.TrustEncoding
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The send step and the session callbacks of the protected push (design D1 and D2). */
@OptIn(ExperimentalCoroutinesApi::class)
internal class SessionHostPushTest : SessionHostFixture() {
    @Test
    fun `opened once for a full session`() = runTest {
        val client = TestClient()
        val host = host { engine(client) }
        authenticate(host, ConnectionGeneration("aa", 1), client)

        val prefix = host.authenticatedSessions().single().sessionIdPrefix
        assertEquals(listOf(TrustEncoding.hex(prefix)), events.opened.map { it.first })
    }

    @Test
    fun `opened is not called for a recovery session`() = runTest {
        val client = TestClient()
        below = client
        val host = host { engine(client, state = LocalRecordState.PENDING) }
        authenticate(host, ConnectionGeneration("aa", 1), client)

        assertTrue(events.opened.isEmpty())
    }

    @Test
    fun `closed for every authenticated session`() = runTest {
        val clients = listOf(TestClient(), TestClient(), TestClient())
        val host = host { gen -> engine(clients[gen.serial.toInt() - 1]) }
        val gens = clients.indices.map { ConnectionGeneration("a$it", it + 1L) }
        clients.indices.forEach { authenticate(host, gens[it], clients[it]) }

        host.onDisconnected(gens[0])
        runCurrent()
        host.closePeer(TrustEncoding.hex(clients[1].installationId))
        host.shutdown()

        assertEquals(events.opened.map { it.first }, events.closed)
    }

    @Test
    fun `records are built inside the step`() = runTest {
        val client = TestClient()
        val release = CompletableDeferred<Unit>()
        val handler = object : ApplicationHandler {
            override fun handles(type: Int) = type == RecordType.EVENT_ACK.wire
            override suspend fun handle(type: Int, body: ByteArray, reply: suspend (Int, ByteArray) -> Unit) = release.await()
        }
        val host = host { engine(client, handler) }
        val gen = ConnectionGeneration("aa", 1)
        authenticate(host, gen, client)
        val before = wire.of(gen).size

        host.onRecord(gen, client.record(RecordType.EVENT_ACK.wire, 1uL, ByteArray(32))) { }
        runCurrent()
        var built = false
        val sent = async {
            sender().send {
                built = true
                listOf(UnpromptedApplication(RecordType.PHONE_POLICY_STATE.wire, byteArrayOf(2, 4)), push(ByteArray(40)))
            }
        }
        runCurrent()
        assertFalse("the step waits behind the handler", built)

        release.complete(Unit)
        runCurrent()

        assertTrue(sent.await())
        val records = wire.of(gen).drop(before)
        assertEquals(
            listOf(RecordType.PHONE_POLICY_STATE.wire, RecordType.PUSH_EVENT.wire),
            listOf(client.openPhoneRecord(records[0], 1uL).type, client.openPhoneRecord(records[1], 2uL).type),
        )
    }

    @Test
    fun `an empty list sends nothing`() = runTest {
        val client = TestClient()
        lateinit var created: PhoneSessionEngine
        val host = host { engine(client).also { created = it } }
        authenticate(host, ConnectionGeneration("aa", 1), client)
        val next = created.outboundSequenceForTest

        assertFalse(sender().send { emptyList() })
        assertTrue(created.isOpen)
        assertEquals(next, created.outboundSequenceForTest)
    }

    @Test
    fun `an ended session does not run the callback`() = runTest {
        val client = TestClient()
        val host = host { engine(client) }
        val gen = ConnectionGeneration("aa", 1)
        authenticate(host, gen, client)
        host.onDisconnected(gen)
        runCurrent()
        var ran = false

        assertFalse(sender().send { true.also { ran = it }.let { emptyList() } })
        assertFalse(ran)
    }

    @Test
    fun `session that ends during the callback sends nothing`() = runTest {
        val client = TestClient()
        val release = CompletableDeferred<Unit>()
        val host = host { engine(client) }
        val gen = ConnectionGeneration("aa", 1)
        authenticate(host, gen, client)
        val before = wire.of(gen).size
        val body = ByteArray(40) { 1 }

        val sent = async { sender().send { release.await().let { listOf(push(body)) } } }
        runCurrent()
        host.onDisconnected(gen)
        release.complete(Unit)
        runCurrent()

        assertFalse(sent.await())
        assertEquals(before, wire.of(gen).size)
        assertArrayEquals(ByteArray(40), body)
    }

    @Test
    fun `removal requested while the callback runs`() = runTest {
        val client = TestClient()
        val release = CompletableDeferred<Unit>()
        val ops = object : RemovalOperations {
            override suspend fun deleteFenced(peerId: String) = Unit
        }
        val host = host { engine(client, RemovalHandler(ops)) }
        val gen = ConnectionGeneration("aa", 1)
        authenticate(host, gen, client)
        val before = wire.of(gen).size
        val body = ByteArray(40) { 1 }

        val sent = async { sender().send { release.await().let { listOf(push(body)) } } }
        runCurrent()
        val removal = async { host.requestRemoval(TrustEncoding.hex(client.installationId)) }
        runCurrent()
        release.complete(Unit)
        runCurrent()

        assertFalse(sent.await())
        assertArrayEquals(ByteArray(40), body)
        val records = wire.of(gen).drop(before)
        assertEquals(1, records.size)
        assertEquals(RecordType.REMOVAL_REQUEST.wire, client.openPhoneRecord(records[0], 1uL).type)
        host.onRecord(gen, client.record(RecordType.REMOVAL_RESPONSE.wire, 1uL)) { }
        runCurrent()
        assertEquals(RemovalResult.REMOVED, removal.await())
    }

    @Test
    fun `transport refusal ends only this session`() = runTest {
        val clients = listOf(TestClient(), TestClient())
        val host = host { gen -> engine(clients[gen.serial.toInt() - 1]) }
        val gens = clients.indices.map { ConnectionGeneration("a$it", it + 1L) }
        clients.indices.forEach { authenticate(host, gens[it], clients[it]) }
        wire.refuse = gens[0]

        assertFalse(sender(0).send { listOf(push(ByteArray(40))) })
        assertTrue(sender(1).send { listOf(push(ByteArray(40))) })
        assertEquals(listOf(gens[0]), wire.closed)
        assertEquals(listOf(sessionId(0)), events.closed)
    }

    @Test
    fun `a requested removal refuses the callback`() = runTest {
        val client = TestClient()
        val settled = CompletableDeferred<Unit>()
        val waiting = object : SessionEvents by events {
            override suspend fun settled(sessionId: String) = settled.await()
        }
        val host = SessionHost(backgroundScope, wire, { engine(client) }, Trust(), { clock.now }, events = waiting)
        authenticate(host, ConnectionGeneration("aa", 1), client)
        val removal = async { host.requestRemoval(TrustEncoding.hex(client.installationId)) }
        runCurrent()
        var ran = false

        assertFalse(sender().send { true.also { ran = it }.let { emptyList() } })
        assertFalse(ran)
        removal.cancel()
    }
}
