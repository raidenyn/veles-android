package me.nagaev.veles.sharing

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.pairing.Decision
import me.nagaev.veles.pairing.Outgoing
import me.nagaev.veles.pairing.PairingAdmission
import me.nagaev.veles.pairing.PairingConnection
import me.nagaev.veles.pairing.PairingFrameType
import me.nagaev.veles.pairing.PairingFrames
import me.nagaev.veles.pairing.ProofRegistry
import me.nagaev.veles.pairing.RejectingPairingConnection
import me.nagaev.veles.pairing.VelesPairingCore
import me.nagaev.veles.session.FakeClock
import me.nagaev.veles.session.PhoneSessionEngine
import me.nagaev.veles.session.PreAuthCodec
import me.nagaev.veles.session.Role
import me.nagaev.veles.session.SignatureFrame
import me.nagaev.veles.session.TestClient
import me.nagaev.veles.session.TestIdentity
import me.nagaev.veles.session.TestPeers
import me.nagaev.veles.trust.ActivationStep
import me.nagaev.veles.trust.InstallationIdentity
import me.nagaev.veles.trust.InstallationTrustRepository
import me.nagaev.veles.trust.PendingPeer
import me.nagaev.veles.trust.TrustedPeer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `SessionHost`'s per-connection dispatcher: the first frame selects the pairing machine
 * or the reconnect engine, the reconnect frame set is unchanged, malformed reconnect
 * traffic never spends the pairing budgets, and shutdown releases the pairing execution
 * and the window.
 *
 * Plain JUnit: the pairing path here drives the real host core, which a Robolectric
 * sandbox class loader must never load.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SessionHostRoutingTest {
    private val phone = TestIdentity.generate()
    private val client = TestClient()
    private val clock = FakeClock()
    private val wire = RecordingTransport()
    private val core = VelesPairingCore()
    private var pairingConnections = 0

    private fun TestScope.host(
        pairing: ((ConnectionGeneration) -> PairingConnection)? = null,
        engine: (ConnectionGeneration) -> PhoneSessionEngine = { knownPeerEngine() },
    ): SessionHost {
        val factory: (ConnectionGeneration) -> PairingConnection = { gen ->
            pairingConnections++
            pairing?.invoke(gen) ?: RejectingPairingConnection()
        }
        return SessionHost(backgroundScope, wire, engine, NoTrust, { clock.now }, factory)
    }

    private fun knownPeerEngine(): PhoneSessionEngine = TestPeers.engine(
        phone.signer,
        TestPeers.lookup(TestPeers.record(client)),
        clock,
    )

    private suspend fun TestScope.deliver(host: SessionHost, gen: ConnectionGeneration, frame: ByteArray) {
        host.onConnected(gen)
        runCurrent()
        host.onRecord(gen, frame.copyOf(), RecordAdmission { })
        runCurrent()
    }

    /** Drives the reconnect handshake on [gen] until the known peer is authenticated. */
    private suspend fun TestScope.authenticate(host: SessionHost, gen: ConnectionGeneration) {
        host.onConnected(gen)
        runCurrent()
        host.onRecord(gen, client.helloFrame.copyOf(), RecordAdmission { })
        runCurrent()
        val handshake = wire.sent.filter { it.gen == gen }
        val phoneHelloPayload = PreAuthCodec.decode(handshake[0].bytes).second
        val phoneSignature = SignatureFrame.decode(
            PreAuthCodec.decode(handshake[1].bytes).second,
            Role.PHONE,
        ).signature
        client.acceptPhoneHello(phoneHelloPayload, phoneSignature)
        host.onRecord(gen, client.signatureFrame(), RecordAdmission { })
        runCurrent()
        val token = requireNotNull(wire.sent.last().token) { "the phone reconnect_confirm must be tokened" }
        host.onRecord(gen, client.confirmRecord(), RecordAdmission { })
        runCurrent()
        host.onSendComplete(gen, token, true)
        runCurrent()
    }

    private fun sentFrames(gen: ConnectionGeneration): List<String> = wire.sent.filter { it.gen == gen }.map { hex(it.bytes) }

    /**
     * A pairing machine that answers with a marker frame: if a reconnect frame is ever routed
     * to the pairing path, the marker reaches the wire and [frames] is non-empty.
     */
    private class RecordingPairingConnection : PairingConnection {
        val frames = mutableListOf<ByteArray>()

        override fun boundPeerId(): String? = null

        override fun eraseNow() = Unit

        override suspend fun onFrame(bytes: ByteArray): List<Outgoing> {
            frames += bytes.copyOf()
            return listOf(Outgoing.Frame(byteArrayOf(PAIRING_MARKER.toByte())), Outgoing.Disconnect)
        }

        override suspend fun onTick(): List<Outgoing> = emptyList()

        override suspend fun onDisconnect() = Unit

        override suspend fun cancel(): List<Outgoing> = emptyList()
    }

    @Test
    fun protected_record_after_authentication_stays_on_the_reconnect_engine() = runTest {
        val machine = RecordingPairingConnection()
        val host = host(pairing = { machine })
        val gen = ConnectionGeneration("aa", 1)
        authenticate(host, gen)
        val handshake = sentFrames(gen)
        assertEquals("the generation is authenticated", 3, handshake.size)

        // A protected client-to-phone record starts `01 01 01` (version, schema, direction).
        // Bytes 1-2 of a 260-byte record read as a 257-byte pairing payload, so a host that
        // re-checks every frame would tear the authenticated engine down for the pairing path.
        val record = ByteArray(PROTECTED_RECORD_BYTES).also {
            it[VERSION_BYTE] = 1
            it[SCHEMA_BYTE] = 1
            it[DIRECTION_BYTE] = 1
        }
        host.onRecord(gen, record, RecordAdmission { })
        runCurrent()

        assertTrue("the frame never reaches a pairing machine", machine.frames.isEmpty())
        assertEquals("the reconnect engine alone answered", handshake, sentFrames(gen))
        assertEquals("the engine, not the pairing machine, ended the generation", listOf(gen), wire.closed)

        host.shutdown()
    }

    @Test
    fun pairing_request_mid_handshake_stays_on_the_reconnect_engine() = runTest {
        val machine = RecordingPairingConnection()
        val host = host(pairing = { machine })
        val gen = ConnectionGeneration("aa", 1)
        host.onConnected(gen)
        runCurrent()
        host.onRecord(gen, client.helloFrame.copyOf(), RecordAdmission { })
        runCurrent()
        val handshake = sentFrames(gen)
        assertEquals("the engine answered the first frame", 2, handshake.size)

        // Only the first frame chooses the path: a pairing_request after reconnect_hello is
        // still reconnect traffic and must not build a pairing machine or spend its budget.
        host.onRecord(gen, requestFrame(), RecordAdmission { })
        runCurrent()

        assertTrue("the second frame never reaches a pairing machine", machine.frames.isEmpty())
        assertEquals(
            "the reconnect engine answered with its own pre-auth reject",
            handshake + PREAUTH_REJECT_HEX,
            sentFrames(gen),
        )
        assertEquals("the engine ended the generation", listOf(gen), wire.closed)

        host.shutdown()
    }

    @Test
    fun reconnect_frame_set_unchanged() = runTest {
        val host = host()
        val gen = ConnectionGeneration("aa", 1)

        deliver(host, gen, client.helloFrame)

        val types = wire.sent.filter { it.gen == gen }.map { it.bytes[0].toInt() and U8_MASK }
        assertEquals("the phone hello and signature frames are unchanged", listOf(HELLO, SIGNATURE), types)
        assertEquals("reconnect traffic never builds a pairing machine", 0, pairingConnections)
        assertTrue(wire.closed.isEmpty())

        host.shutdown()
    }

    @Test
    fun default_rejection_answers_every_generation() = runTest {
        // No pairing factory: every generation gets its own default rejection.
        val host = host()

        repeat(DEFAULT_GENERATIONS) { index ->
            val gen = ConnectionGeneration("d$index", index.toLong() + 1)
            deliver(host, gen, requestFrame())
            assertEquals(
                "generation ${index + 1} must get the generic frame and a close",
                listOf("0f0000"),
                wire.sent.filter { it.gen == gen }.map { hex(it.bytes) },
            )
            assertEquals(listOf(gen), wire.closed.filter { it == gen })
        }

        assertEquals("the default path handled every generation", DEFAULT_GENERATIONS, pairingConnections)
        host.shutdown()
    }

    @Test
    fun malformed_pairing_first_frames_spend_the_pairing_budget() = runTest {
        val endpoint = endpoint()
        val host = host(pairing = { gen -> endpoint.connection(gen.serial) })

        // `0x02`-`0x05` first frames are unambiguous pairing traffic and count as malformed.
        repeat(MALFORMED_PAIRING_FRAMES) { index ->
            val gen = ConnectionGeneration("bad$index", index.toLong() + 1)
            deliver(host, gen, byteArrayOf(((index % MALFORMED_TYPES) + FIRST_MALFORMED_TYPE).toByte(), 0, 0))
            assertEquals(
                "malformed generation ${index + 1} is rejected generically",
                listOf("0f0000"),
                wire.sent.filter { it.gen == gen }.map { hex(it.bytes) },
            )
        }

        endpoint.window.open()
        val gen = ConnectionGeneration("pairing", PAIRING_GENERATION)
        deliver(host, gen, requestFrame())

        assertEquals(
            "twenty malformed pairing connections block the next request",
            listOf("0f0000"),
            wire.sent.filter { it.gen == gen }.map { hex(it.bytes) },
        )
        assertTrue("no offer is emitted", wire.sent.filter { it.gen == gen }.none { it.bytes[0].toInt() == OFFER })
        assertEquals("every malformed generation used the pairing path", MALFORMED_PAIRING_FRAMES + 1, pairingConnections)

        host.shutdown()
        endpoint.shutdown()
    }

    @Test
    fun one_byte_0x03_first_frame_counts_as_a_malformed_pairing_connection() = runTest {
        val endpoint = endpoint()
        val host = host(pairing = { gen -> endpoint.connection(gen.serial) })

        // A single-byte `pairing_client_point`: no envelope, but still `0x03` pairing traffic.
        repeat(MALFORMED_PAIRING_FRAMES) { index ->
            val gen = ConnectionGeneration("short$index", index.toLong() + 1)
            deliver(host, gen, byteArrayOf(0x03))
            assertEquals(
                "short generation ${index + 1} is rejected generically",
                listOf("0f0000"),
                wire.sent.filter { it.gen == gen }.map { hex(it.bytes) },
            )
        }

        endpoint.window.open()
        val gen = ConnectionGeneration("pairing", PAIRING_GENERATION)
        deliver(host, gen, requestFrame())

        assertEquals(
            "twenty one-byte 0x03 frames block the next request",
            listOf("0f0000"),
            wire.sent.filter { it.gen == gen }.map { hex(it.bytes) },
        )
        assertTrue("no offer is emitted", wire.sent.filter { it.gen == gen }.none { it.bytes[0].toInt() == OFFER })

        host.shutdown()
        endpoint.shutdown()
    }

    @Test
    fun no_window_pairing_request_rejected_generically() = runTest {
        val endpoint = endpoint()
        val host = host(pairing = { gen -> endpoint.connection(gen.serial) })
        val gen = ConnectionGeneration("aa", 1)

        deliver(host, gen, requestFrame())

        assertEquals(
            "no open window is the generic empty preauth_reject",
            listOf("0f0000"),
            wire.sent.filter { it.gen == gen }.map { hex(it.bytes) },
        )
        assertEquals("the pairing path handled the first frame", 1, pairingConnections)
        assertEquals("the connection is closed", listOf(gen), wire.closed)
        assertEquals("no core execution exists", 0, core.openHandles())
        assertFalse("the window stays closed", endpoint.window.isOpen())

        host.shutdown()
    }

    @Test
    fun reconnect_malformed_does_not_use_pairing_budget() = runTest {
        val endpoint = endpoint()
        val host = host(pairing = { gen -> endpoint.connection(gen.serial) })

        // Malformed *reconnect* traffic: a truncated reconnect_hello on each generation.
        repeat(MALFORMED_RECONNECT_CONNECTIONS) { index ->
            val gen = ConnectionGeneration("m$index", index.toLong() + 1)
            deliver(host, gen, TRUNCATED_HELLO.copyOf())
        }

        endpoint.window.open()
        val gen = ConnectionGeneration("pairing", PAIRING_GENERATION)
        deliver(host, gen, requestFrame())

        assertEquals(
            "the pairing malformed-connection budget is untouched by reconnect traffic",
            OFFER,
            wire.sent.filter { it.gen == gen }.single().bytes[0].toInt() and U8_MASK,
        )

        host.shutdown()
        endpoint.shutdown()
    }

    @Test
    fun shutdown_erases_window_and_closes_handle() = runTest {
        val endpoint = endpoint()
        val host = host(pairing = { gen -> endpoint.connection(gen.serial) })
        endpoint.window.open()
        val gen = ConnectionGeneration("aa", 1)

        deliver(host, gen, requestFrame())
        assertEquals("the offer holds one core handle", 1, core.openHandles())
        assertTrue(endpoint.window.isOpen())

        host.shutdown()
        endpoint.shutdown()
        runCurrent()

        assertEquals("service shutdown closes the execution", 0, core.openHandles())
        assertFalse("service shutdown closes the window", endpoint.window.isOpen())
        assertTrue("the pairing id is erased", endpoint.window.pairingId.isEmpty())
    }

    @Test
    fun a_second_endpoint_keeps_the_rolling_attempt_budget() = runTest {
        val admission = admission()
        val first = endpoint(admission)
        first.window.open()
        repeat(ROLLING_ATTEMPTS) {
            assertEquals(Decision.Allow, admission.chargeAttempt(first.window.pairingId))
        }
        first.shutdown()

        val second = endpoint(admission)
        val host = host(pairing = { gen -> second.connection(gen.serial) })
        second.window.open()
        val gen = ConnectionGeneration("aa", 1)
        deliver(host, gen, requestFrame())
        deliver(host, gen, PairingFrames.encode(PairingFrameType.PB, TestIdentity.generate().publicKey))

        assertEquals("0f0000", hex(wire.sent.filter { it.gen == gen }.last().bytes))
        host.shutdown()
        second.shutdown()
    }

    @Test
    fun a_second_endpoint_offers_a_fresh_pa_to_its_first_connection() = runTest {
        val admission = admission()
        for (endpoint in listOf(endpoint(admission), endpoint(admission))) {
            val host = host(pairing = { gen -> endpoint.connection(gen.serial) })
            endpoint.window.open()
            val gen = ConnectionGeneration("aa", 1)

            deliver(host, gen, requestFrame())

            assertEquals(OFFER, wire.sent.last { it.gen == gen }.bytes[0].toInt() and U8_MASK)
            wire.sent.clear()
            host.shutdown()
            endpoint.shutdown()
        }
    }

    @Test
    fun the_window_closes_at_its_deadline_without_any_access() = runTest {
        val time = { testScheduler.currentTime }
        val admission = PairingAdmission(clock = time)
        val endpoint = endpoint(admission, time, timedScope())
        assertTrue(endpoint.control.start())
        assertEquals(Decision.Allow, admission.paAllowed(CONN))
        assertEquals(Decision.Reject, admission.paAllowed(CONN))
        val changes = SharingRuntime.changes.value

        advanceTimeBy(WINDOW_MILLIS - 1)
        runCurrent()
        assertEquals(changes, SharingRuntime.changes.value)

        advanceTimeBy(1)
        runCurrent()
        assertEquals(changes + 1, SharingRuntime.changes.value)
        assertEquals("the record of the connection is gone", Decision.Allow, admission.paAllowed(CONN))
    }

    @Test
    fun a_clock_that_lags_makes_the_job_wait_again() = runTest {
        var lag = 0L
        val time = { testScheduler.currentTime - lag }
        val admission = PairingAdmission(clock = time)
        val endpoint = endpoint(admission, time, timedScope())
        endpoint.control.start()
        val changes = SharingRuntime.changes.value

        lag = SLEEP_MILLIS
        advanceTimeBy(WINDOW_MILLIS)
        runCurrent()
        assertEquals("the deadline has not passed on the clock", changes, SharingRuntime.changes.value)

        advanceTimeBy(SLEEP_MILLIS)
        runCurrent()
        assertEquals(changes + 1, SharingRuntime.changes.value)
    }

    @Test
    fun a_wake_after_deep_sleep_erases_the_window_at_once() = runTest {
        var slept = 0L
        val time = { testScheduler.currentTime + slept }
        val admission = PairingAdmission(clock = time)
        val scope = timedScope()
        val endpoint = endpoint(admission, time, scope)
        endpoint.control.start()
        assertEquals(Decision.Allow, admission.paAllowed(CONN))
        val changes = SharingRuntime.changes.value

        slept = WINDOW_MILLIS
        endpoint.onWake()
        endpoint.onWake()

        assertEquals(changes + 1, SharingRuntime.changes.value)
        assertEquals("the record of the connection is gone", Decision.Allow, admission.paAllowed(CONN))
        advanceUntilIdle()
        assertEquals("the job of the deadline is gone", 0L, testScheduler.currentTime)
    }

    @Test
    fun a_wake_inside_the_window_leaves_it_open() = runTest {
        val time = { testScheduler.currentTime }
        val endpoint = endpoint(time = time, scope = timedScope())
        endpoint.control.start()
        val changes = SharingRuntime.changes.value

        endpoint.onWake()

        assertTrue(endpoint.window.isOpen())
        assertEquals(changes, SharingRuntime.changes.value)
        endpoint.shutdown()
    }

    @Test
    fun an_old_deadline_leaves_a_new_window_open() = runTest {
        val time = { testScheduler.currentTime }
        val endpoint = endpoint(time = time, scope = timedScope())
        endpoint.control.start()
        advanceTimeBy(SLEEP_MILLIS)
        endpoint.control.cancel()
        endpoint.control.start()
        val code = endpoint.control.code()

        advanceTimeBy(WINDOW_MILLIS - SLEEP_MILLIS)
        runCurrent()

        assertTrue(endpoint.window.isOpen())
        assertEquals(code, endpoint.control.code())
        endpoint.shutdown()
    }

    @Test
    fun shutdown_leaves_no_job_waiting_for_the_window() = runTest {
        val scope = timedScope()
        val endpoint = endpoint(time = { testScheduler.currentTime }, scope = scope)
        endpoint.control.start()
        runCurrent()

        endpoint.shutdown()
        advanceUntilIdle()

        assertEquals("nothing waited for the deadline", 0L, testScheduler.currentTime)
    }

    @Test
    fun a_new_window_drops_the_counters_of_the_cancelled_one() = runTest {
        val admission = admission()
        val endpoint = endpoint(admission = admission, time = { testScheduler.currentTime }, scope = timedScope())
        endpoint.control.start()
        val cancelled = endpoint.window.pairingId
        admission.chargeAttempt(cancelled)
        endpoint.control.cancel()

        endpoint.control.start()

        assertEquals(0, admission.attemptsChargedForTest(cancelled))
    }

    private fun TestScope.endpoint(
        admission: PairingAdmission = admission(),
        time: () -> Long = { clock.now },
        scope: CoroutineScope = backgroundScope,
    ) = PairingEndpoint(
        clock = time,
        trust = NoTrust,
        proofs = ProofRegistry(),
        admission = admission,
        coreFactory = { core },
        scope = scope,
    )

    private fun TestScope.timedScope() = CoroutineScope(StandardTestDispatcher(testScheduler))

    private fun admission() = PairingAdmission(clock = { clock.now })

    private fun requestFrame(): ByteArray {
        val caps = byteArrayOf(0x01)
        val payload = ByteArray(REQUEST_FIXED_BYTES + caps.size)
        payload[CAPS_LEN_OFFSET + 1] = caps.size.toByte()
        caps.copyInto(payload, REQUEST_FIXED_BYTES)
        payload[VERSION_OFFSET + 1] = 1
        return PairingFrames.encode(PairingFrameType.REQUEST, payload)
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { (it.toInt() and U8_MASK).toString(16).padStart(2, '0') }

    private class RecordingTransport : SessionTransport {
        val sent = mutableListOf<Wire.Sent>()
        val closed = mutableListOf<ConnectionGeneration>()

        override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean {
            sent += Wire.Sent(gen, bytes.copyOf(), token)
            return true
        }

        override fun close(gen: ConnectionGeneration) {
            closed += gen
        }
    }

    private sealed interface Wire {
        data class Sent(val gen: ConnectionGeneration, val bytes: ByteArray, val token: Long?)
    }

    private object NoTrust : InstallationTrustRepository {
        override suspend fun identity(): InstallationIdentity = error("not used")
        override suspend fun peers(): List<TrustedPeer> = emptyList()
        override suspend fun activePeers(): List<TrustedPeer> = emptyList()
        override suspend fun addPending(peer: PendingPeer) = error("not used")
        override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) = error("not used")
        override suspend fun revoke(peerId: String) = error("not used")
        override suspend fun beginRevocation(peerId: String) = error("not used")
        override suspend fun endRevocation(peerId: String) = error("not used")

        // The routing tests authenticate a known peer: the mark is the one trust write the
        // host performs, and reconnect routing is what they assert, so it is a no-op here.
        override suspend fun markAuthenticated(peerId: String) = Unit

        override suspend fun resetIdentity() = error("not used")
    }

    private companion object {
        const val ROLLING_ATTEMPTS = 5
        const val WINDOW_MILLIS = 300_000L
        const val SLEEP_MILLIS = 10_000L
        const val CONN = 7_000L
        const val U8_MASK = 0xFF
        const val HELLO = 0x06
        const val SIGNATURE = 0x07
        const val OFFER = 0x02
        const val REQUEST_FIXED_BYTES = 20
        const val VERSION_OFFSET = 16
        const val CAPS_LEN_OFFSET = 18
        const val MALFORMED_RECONNECT_CONNECTIONS = 21
        const val DEFAULT_GENERATIONS = 2
        const val MALFORMED_PAIRING_FRAMES = 20
        const val MALFORMED_TYPES = 4
        const val FIRST_MALFORMED_TYPE = 0x02
        const val PAIRING_GENERATION = 100L
        const val PROTECTED_RECORD_BYTES = 260
        const val VERSION_BYTE = 0
        const val SCHEMA_BYTE = 1
        const val DIRECTION_BYTE = 2
        const val PAIRING_MARKER = 0x33
        const val PREAUTH_REJECT_HEX = "0f0000"
        val TRUNCATED_HELLO = byteArrayOf(0x06, 0, 5, 1)
    }
}
