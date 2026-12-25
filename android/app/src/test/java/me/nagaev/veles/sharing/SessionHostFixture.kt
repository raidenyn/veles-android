package me.nagaev.veles.sharing

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import me.nagaev.veles.session.ApplicationHandler
import me.nagaev.veles.session.FakeClock
import me.nagaev.veles.session.LocalRecordState
import me.nagaev.veles.session.PhoneSessionEngine
import me.nagaev.veles.session.PreAuthCodec
import me.nagaev.veles.session.RecordSender
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.Role
import me.nagaev.veles.session.SessionEvents
import me.nagaev.veles.session.SignatureFrame
import me.nagaev.veles.session.TestClient
import me.nagaev.veles.session.TestIdentity
import me.nagaev.veles.session.TestPeers
import me.nagaev.veles.session.UnpromptedApplication
import me.nagaev.veles.trust.ActivationStep
import me.nagaev.veles.trust.InstallationIdentity
import me.nagaev.veles.trust.InstallationTrustRepository
import me.nagaev.veles.trust.PendingPeer
import me.nagaev.veles.trust.TrustedPeer
import org.junit.Test

/** A session host over a recording wire, shared by the host tests. */
@OptIn(ExperimentalCoroutinesApi::class)
internal abstract class SessionHostFixture {
    protected val phone = TestIdentity.generate()
    protected val clock = FakeClock()
    protected val wire = Wires()
    protected val events = Events()

    protected class Events : SessionEvents {
        val opened = mutableListOf<Pair<String, RecordSender>>()
        val closed = mutableListOf<String>()
        override fun opened(sessionId: String, sender: RecordSender) {
            opened += sessionId to sender
        }

        override fun closed(sessionId: String) {
            closed += sessionId
        }
    }

    protected class Wires : SessionTransport {
        val sent = mutableListOf<Pair<ConnectionGeneration, ByteArray>>()
        val tokens = mutableListOf<Long?>()
        val closed = mutableListOf<ConnectionGeneration>()
        var refuse: ConnectionGeneration? = null

        override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean {
            sent += gen to bytes.copyOf()
            tokens += token
            return gen != refuse
        }

        override fun close(gen: ConnectionGeneration) {
            closed += gen
        }

        fun of(gen: ConnectionGeneration) = sent.filter { it.first == gen }.map { it.second }
    }

    protected class Trust : InstallationTrustRepository {
        override suspend fun identity(): InstallationIdentity = error("unused")
        override suspend fun peers(): List<TrustedPeer> = emptyList()
        override suspend fun activePeers(): List<TrustedPeer> = emptyList()
        override suspend fun addPending(peer: PendingPeer) = error("unused")
        override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) = error("unused")
        override suspend fun revoke(peerId: String) = error("unused")
        override suspend fun beginRevocation(peerId: String) = error("unused")
        override suspend fun endRevocation(peerId: String) = error("unused")
        override suspend fun markAuthenticated(peerId: String) = Unit
        override suspend fun resetIdentity() = error("unused")
    }

    protected fun TestScope.host(factory: (ConnectionGeneration) -> PhoneSessionEngine): SessionHost {
        val now = { clock.now }
        return SessionHost(backgroundScope, wire, factory, Trust(), now, events = events)
    }

    protected fun engine(
        client: TestClient,
        handler: ApplicationHandler? = null,
        state: LocalRecordState = LocalRecordState.ACTIVE,
    ): PhoneSessionEngine {
        val lookup = TestPeers.lookup(TestPeers.record(client, state))
        return TestPeers.engine(phone.signer, lookup, clock, handler)
    }

    protected fun TestScope.authenticate(host: SessionHost, gen: ConnectionGeneration, client: TestClient) {
        host.onConnected(gen)
        runCurrent()
        host.onRecord(gen, client.helloFrame.copyOf()) { }
        runCurrent()
        val handshake = wire.of(gen)
        client.acceptPhoneHello(
            PreAuthCodec.decode(handshake[0]).second,
            SignatureFrame.decode(PreAuthCodec.decode(handshake[1]).second, Role.PHONE).signature,
        )
        host.onRecord(gen, client.signatureFrame()) { }
        runCurrent()
        val token = requireNotNull(wire.tokens.last())
        val peerState = if (client === below) TestClient.PEER_STATE_BELOW_ACTIVE else TestClient.PEER_STATE_ACTIVE
        host.onRecord(gen, client.confirmRecord(peerState)) { }
        runCurrent()
        host.onSendComplete(gen, token, true)
        runCurrent()
    }

    protected var below: TestClient? = null

    protected fun push(body: ByteArray) = UnpromptedApplication(RecordType.PUSH_EVENT.wire, body)

    protected fun sessionId(index: Int) = events.opened[index].first

    protected fun sender(index: Int = 0) = events.opened[index].second
}
