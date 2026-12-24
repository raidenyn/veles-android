package me.nagaev.veles.delivery

import kotlinx.coroutines.runBlocking
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.SessionClass
import me.nagaev.veles.session.SessionContext
import me.nagaev.veles.session.SessionReject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private val ID = ByteArray(16) { (it + 1).toByte() }
private val EVENT_ID = "ab".repeat(16)

class OtpPullHandlerTest {

    private class Sent(val type: Int, val copy: ByteArray, val original: ByteArray)

    private val event = LiveOtpEvent(OtpEvent(EVENT_ID, 7, OtpEventContent("918273", "Test Shop", 10050uL, 2, "THB")), 60)
    private val lit = PhoneState(interactive = true, unlocked = false)
    private var decision: DeliveryDecision = eligible(listOf(event))
    private var recentCalls = 0
    private var installationId = ID
    private var idReads = 0
    private val log = mutableListOf<String>()
    private val acknowledged = mutableListOf<Pair<String, String>>()
    private val blockedSessions = mutableListOf<String>()

    private val shared = OtpPullHandler(
        installationId = {
            idReads++
            installationId
        },
        recent = {
            recentCalls++
            decision
        },
        observer = object : PullObserver {
            override fun acknowledged(sessionId: String, eventId: String) {
                acknowledged += sessionId to eventId
            }

            override fun blocked(sessionId: String) {
                blockedSessions += sessionId
            }
        },
        log = { log += it },
    )

    private fun eligible(events: List<LiveOtpEvent>) = DeliveryDecision.Eligible(DeliveryPolicy.ALWAYS, PhoneState(false, false), events)

    private fun session() = shared.forSession(SessionContext(ByteArray(8), SessionClass.FULL, "peer", null, 1, null))

    private fun send(
        handler: me.nagaev.veles.session.ApplicationHandler,
        type: RecordType,
        body: ByteArray = ByteArray(0),
    ): List<Sent> {
        val sent = mutableListOf<Sent>()
        runBlocking { handler.handle(type.wire, body) { t, b -> sent += Sent(t, b.copyOf(), b) } }
        return sent
    }

    private fun ack(installation: ByteArray = ID, eventByte: Int = 0xab) = installation + ByteArray(16) { eventByte.toByte() }

    @Test
    fun `eligible events`() {
        val sent = send(session(), RecordType.PULL_REQUEST).single()

        assertEquals(RecordType.PULL_EVENTS.wire, sent.type)
        assertArrayEquals(OtpRecordCodec.pullEvents(ID, listOf(event)), sent.copy)
    }

    @Test
    fun `eligible and empty`() {
        decision = eligible(emptyList())

        assertArrayEquals(byteArrayOf(0), send(session(), RecordType.PULL_REQUEST).single().copy)
    }

    @Test
    fun blocked() {
        decision = DeliveryDecision.Blocked(DeliveryPolicy.UNLOCKED_ONLY, lit)

        val sent = send(session(), RecordType.PULL_REQUEST).single()

        assertEquals(RecordType.PHONE_POLICY_STATE.wire, sent.type)
        assertArrayEquals(byteArrayOf(0x00, 0x09), sent.copy)
    }

    @Test
    fun disabled() {
        decision = DeliveryDecision.Disabled
        val handler = session()

        assertThrows(SessionReject::class.java) {
            runBlocking { handler.handle(RecordType.PULL_REQUEST.wire, ByteArray(0)) { _, _ -> error("no reply") } }
        }
    }

    @Test
    fun `decision is taken for every pull`() {
        val handler = session()
        send(handler, RecordType.PULL_REQUEST)
        decision = DeliveryDecision.Blocked(DeliveryPolicy.UNLOCKED_ONLY, lit)

        val second = send(handler, RecordType.PULL_REQUEST).single()

        assertEquals(RecordType.PHONE_POLICY_STATE.wire, second.type)
        assertEquals(2, recentCalls)
    }

    @Test
    fun `request with a body`() {
        val handler = session()

        assertThrows(SessionReject::class.java) { send(handler, RecordType.PULL_REQUEST, ByteArray(1)) }
        assertEquals(0, recentCalls)
    }

    @Test
    fun `body is erased after reply`() {
        val sent = send(session(), RecordType.PULL_REQUEST).single()

        assertTrue(sent.original.all { it == 0.toByte() })
        assertFalse(sent.copy.all { it == 0.toByte() })
    }

    @Test
    fun acknowledgements() {
        val handler = session()
        assertEquals(0, send(handler, RecordType.EVENT_ACK, ack()).size)
        assertEquals(0, send(handler, RecordType.EVENT_ACK, ack(eventByte = 0x11)).size)

        for (body in listOf(ack(installation = ByteArray(16)), ack().copyOf(31), ack().copyOf(33))) {
            assertThrows(SessionReject::class.java) { send(handler, RecordType.EVENT_ACK, body) }
        }
    }

    @Test
    fun `unusable installation id`() {
        installationId = ByteArray(0)
        val handler = session()

        assertThrows(SessionReject::class.java) { send(handler, RecordType.PULL_REQUEST) }
        assertThrows(SessionReject::class.java) { send(handler, RecordType.EVENT_ACK, ack()) }
    }

    @Test
    fun `id is read per session`() {
        val first = session()
        send(first, RecordType.PULL_REQUEST)
        send(first, RecordType.PULL_REQUEST)
        send(first, RecordType.EVENT_ACK, ack())
        session()

        assertEquals(2, idReads)
    }

    @Test
    fun `shared instance rejects records`() {
        assertThrows(SessionReject::class.java) { send(shared, RecordType.PULL_REQUEST) }
    }

    @Test
    fun `handles only the two types`() {
        val handled = RecordType.entries.filter { shared.handles(it.wire) }

        assertEquals(listOf(RecordType.PULL_REQUEST, RecordType.EVENT_ACK), handled)
    }

    @Test
    fun `log lines`() {
        val handler = session()
        decision = eligible(listOf(event, event))
        send(handler, RecordType.PULL_REQUEST)
        decision = DeliveryDecision.Blocked(DeliveryPolicy.UNLOCKED_ONLY, lit)
        send(handler, RecordType.PULL_REQUEST)
        decision = DeliveryDecision.Disabled
        assertThrows(SessionReject::class.java) { send(handler, RecordType.PULL_REQUEST) }
        send(handler, RecordType.EVENT_ACK, ack())

        assertEquals(listOf("pull eligible count=2", "pull blocked policy=unlocked_only", "pull disabled", "ack"), log)
        for (secret in listOf("918273", "Test Shop", EVENT_ID)) assertTrue(log.none { it.contains(secret) })
    }

    @Test
    fun `an acknowledgement is reported with its session and event`() {
        send(session(), RecordType.EVENT_ACK, ack())

        assertEquals(listOf("0000000000000000" to EVENT_ID), acknowledged)
    }

    @Test
    fun `a refused acknowledgement is not reported`() {
        assertThrows(SessionReject::class.java) { send(session(), RecordType.EVENT_ACK, ack(ByteArray(16))) }

        assertTrue(acknowledged.isEmpty())
    }

    @Test
    fun `only a blocked pull reports blocked`() {
        send(session(), RecordType.PULL_REQUEST)
        assertTrue(blockedSessions.isEmpty())
        decision = DeliveryDecision.Blocked(DeliveryPolicy.UNLOCKED_ONLY, lit)

        send(session(), RecordType.PULL_REQUEST)

        assertEquals(listOf("0000000000000000"), blockedSessions)
    }
}
