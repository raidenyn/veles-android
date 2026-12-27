package me.nagaev.veles.pairing

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import me.nagaev.veles.session.P256
import me.nagaev.veles.session.Role
import me.nagaev.veles.session.TestPeers
import me.nagaev.veles.trust.ActivationStep
import me.nagaev.veles.trust.IdentityKeyStore
import me.nagaev.veles.trust.InstallationIdentity
import me.nagaev.veles.trust.InstallationTrustRepository
import me.nagaev.veles.trust.PendingPeer
import me.nagaev.veles.trust.TrustSnapshot
import me.nagaev.veles.trust.TrustStorage
import me.nagaev.veles.trust.TrustedPeer
import java.security.interfaces.ECPublicKey

private const val HANG_GUARD_MS = 5_000L

internal class EnrollmentCore : PairingCore {
    private val open = LinkedHashSet<Long>()
    private var next = 0L
    private val calls = mutableListOf<String>()
    val ke = ByteArray(16) { 0x11 }
    val ca = ByteArray(32) { 0x0a }
    private val point = TestPeers.uncompressed(P256.generate().public as ECPublicKey)

    override fun start(role: Role, code: ByteArray, context: ByteArray): Started {
        calls += "start"
        val handle = Handle(++next)
        open += handle.bits
        return Started(handle, point.copyOf())
    }

    override fun exchange(handle: Handle, peerPoint: ByteArray): ByteArray {
        calls += "exchange"
        return ca.copyOf()
    }

    override fun confirm(handle: Handle, peerConfirmation: ByteArray): ByteArray {
        calls += "confirm"
        return ByteArray(0)
    }

    override fun finish(handle: Handle): ByteArray {
        calls += "finish"
        open -= handle.bits
        return ke.copyOf()
    }

    override fun close(handle: Handle) {
        calls += "close"
        open -= handle.bits
    }

    override fun openHandles(): Int = open.size

    fun count(name: String): Int = calls.count { it == name }

    fun reset() {
        calls.clear()
    }
}

internal class FlowIdentityKeyStore(private val hex: String) : IdentityKeyStore {
    private var present = false

    override fun publicKey(): String? = if (present) hex else null

    override fun generate(): String {
        present = true
        return hex
    }

    override fun sign(message: ByteArray): ByteArray = ByteArray(0)

    override fun delete() {
        present = false
    }
}

internal class RecordingTrust(
    private val delegate: InstallationTrustRepository,
    private val peersGate: CompletableDeferred<Unit>? = null,
    private val peersEntered: CompletableDeferred<Unit>? = null,
) : InstallationTrustRepository {
    var addPendingCalls = 0
        private set
    val revoked = mutableListOf<String>()

    override suspend fun identity(): InstallationIdentity = delegate.identity()

    /** The duplicate check that suspends before the durable write in [EnrollmentSession.persist]. */
    override suspend fun peers(): List<TrustedPeer> {
        peersEntered?.complete(Unit)
        peersGate?.await()
        return delegate.peers()
    }

    override suspend fun activePeers(): List<TrustedPeer> = delegate.activePeers()

    override suspend fun addPending(peer: PendingPeer) {
        addPendingCalls += 1
        delegate.addPending(peer)
    }

    override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) = delegate.confirm(peerId, step, proof)

    override suspend fun revoke(peerId: String) {
        revoked += peerId
        delegate.revoke(peerId)
    }

    override suspend fun beginRevocation(peerId: String) = delegate.beginRevocation(peerId)

    override suspend fun endRevocation(peerId: String) = delegate.endRevocation(peerId)

    override suspend fun markAuthenticated(peerId: String) = delegate.markAuthenticated(peerId)

    override suspend fun resetIdentity() = delegate.resetIdentity()
}

/** One store call that waits until the test lets it go. */
internal class Hang {
    val entered = CompletableDeferred<Unit>()
    val release = CompletableDeferred<Unit>()

    suspend fun await() {
        entered.complete(Unit)
        release.await()
    }

    suspend fun <T> whileSuspended(call: suspend () -> T, meanwhile: () -> Unit): T = coroutineScope {
        val running = async(Dispatchers.Default) { call() }
        try {
            withTimeout(HANG_GUARD_MS) { entered.await() }
            meanwhile()
        } finally {
            release.complete(Unit)
        }
        running.await()
    }
}

internal class HangingTrust(
    private val delegate: InstallationTrustRepository,
    private val identity: Hang? = null,
    private val addPending: Hang? = null,
    private val confirm: Hang? = null,
    private val confirmAck: Hang? = null,
) : InstallationTrustRepository by delegate {
    override suspend fun identity(): InstallationIdentity {
        identity?.await()
        return delegate.identity()
    }

    override suspend fun addPending(peer: PendingPeer) {
        addPending?.await()
        delegate.addPending(peer)
    }

    override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) {
        confirm?.await()
        if (step == ActivationStep.ACK) confirmAck?.await()
        delegate.confirm(peerId, step, proof)
    }
}

internal class GatedAddPending(
    private val delegate: InstallationTrustRepository,
    private val entered: CompletableDeferred<Unit>,
    private val gate: CompletableDeferred<Unit>,
) : InstallationTrustRepository by delegate {
    override suspend fun addPending(peer: PendingPeer) {
        entered.complete(Unit)
        gate.await()
        delegate.addPending(peer)
    }
}

internal class FailingTrust(private val delegate: InstallationTrustRepository) : InstallationTrustRepository by delegate {
    override suspend fun addPending(peer: PendingPeer): Unit = error("durable storage unavailable")
}

internal class FlowTrustStorage : TrustStorage {
    private var value: TrustSnapshot? = null

    override suspend fun <T> transaction(block: (TrustSnapshot?) -> Pair<TrustSnapshot, T>): T {
        val (next, result) = block(value)
        value = next
        return result
    }

    override suspend fun reset() {
        value = null
    }
}
