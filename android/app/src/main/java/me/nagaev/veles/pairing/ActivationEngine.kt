package me.nagaev.veles.pairing

import kotlinx.coroutines.CancellationException
import me.nagaev.veles.session.ApplicationHandler
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.SessionClass
import me.nagaev.veles.session.SessionContext
import me.nagaev.veles.session.SessionReject
import me.nagaev.veles.session.UnpromptedApplication
import me.nagaev.veles.trust.ActivationStep
import me.nagaev.veles.trust.InstallationTrustRepository
import me.nagaev.veles.trust.TrustEncoding
import me.nagaev.veles.trust.TrustState
import me.nagaev.veles.trust.TrustedPeer
import java.security.MessageDigest

/**
 * The phone-side activation exchange of a signed reconnect (OTP2-STA-010b steps 0, 5 and 6).
 *
 * The [SessionContext] fixes the class, the peer, `ET` and the live OTP2-CRY-019f recovery
 * keys. The handler:
 *  - owes `enrollment_prepare` (stage `0x00`, `K_rec_phone`) whenever the client reported
 *    `peer_state = 0x02`, including `full_pending_peer` (step 0);
 *  - verifies `activation_commit`/`activation_ack` (stages `0x01`/`0x03`, `K_rec_client`) with a
 *    constant-time comparison, registers the verified MAC for exactly this session and only then
 *    asks the trust repository to transition, so the production verifier accepts nothing else;
 *  - re-sends `activation_complete` (stage `0x02`, `K_rec_phone`) after every verified commit,
 *    including the idempotent duplicate in `full_pending_peer`;
 *  - never changes a session's fixed class: a recovery session stays recovery-only through its
 *    own teardown, even when the record becomes active.
 */
class ActivationEngine(
    private val trust: InstallationTrustRepository,
    private val proofs: ProofRegistry = ProofRegistry(),
) : ApplicationHandler {
    override fun handles(type: Int): Boolean = type == RecordType.ACTIVATION_COMMIT.wire || type == RecordType.ACTIVATION_ACK.wire

    override suspend fun handle(
        type: Int,
        body: ByteArray,
        reply: suspend (type: Int, body: ByteArray) -> Unit,
    ): Unit = throw SessionReject()

    override fun forSession(context: SessionContext): ApplicationHandler = SessionActivation(trust, proofs, context)
}

private class SessionActivation(
    private val trust: InstallationTrustRepository,
    private val proofs: ProofRegistry,
    context: SessionContext,
) : ApplicationHandler {
    private val sessionId = TrustEncoding.hex(context.sessionIdPrefix)
    private val peerId = context.peerId
    private val sessionClass = context.sessionClass
    private val peerState = context.peerState
    private val et = context.et?.copyOf()
    private val recovery = context.recovery

    override fun handles(type: Int): Boolean = type == RecordType.ACTIVATION_COMMIT.wire || type == RecordType.ACTIVATION_ACK.wire

    @Suppress("ReturnCount") // One guard per missing session fact.
    override fun unprompted(): List<UnpromptedApplication> {
        if (peerState != PEER_STATE_BELOW_ACTIVE) return emptyList()
        if (sessionClass == SessionClass.FULL) return emptyList()
        val transcript = et ?: return emptyList()
        val keys = recovery ?: return emptyList()
        val mac = try {
            keys.phoneMac(input(transcript, STAGE_PREPARE))
        } catch (_: SessionReject) {
            return emptyList() // Erased: the session is being torn down.
        }
        return listOf(UnpromptedApplication(RecordType.ENROLLMENT_PREPARE.wire, mac))
    }

    @Suppress("ReturnCount") // One guard per missing session fact.
    override suspend fun handle(
        type: Int,
        body: ByteArray,
        reply: suspend (type: Int, body: ByteArray) -> Unit,
    ) {
        if (body.size != AUTHENTICATOR_BYTES) rejectUnverifiable()
        val transcript = et ?: rejectUnverifiable()
        val keys = recovery ?: rejectUnverifiable()
        val step = if (type == RecordType.ACTIVATION_COMMIT.wire) ActivationStep.COMMIT else ActivationStep.ACK
        val stage = if (type == RecordType.ACTIVATION_COMMIT.wire) STAGE_COMMIT else STAGE_ACK
        // A refusal of erased keys is a lost link, never a wrong proof: it deletes nothing.
        val expected = keys.clientMac(input(transcript, stage))
        val matches = try {
            MessageDigest.isEqual(expected, body)
        } finally {
            expected.fill(0)
        }
        // OTP2-CRY-019g / states.json: any unverifiable activation MAC on an incomplete record
        // deletes it before the session ends, so no half-activated trust state survives.
        if (!matches) rejectUnverifiable()
        val peer = trust.peers().firstOrNull { it.installationId == peerId } ?: throw SessionReject()
        if (!applyVerified(peer, step, body)) throw SessionReject()
        if (step == ActivationStep.COMMIT) {
            val complete = keys.phoneMac(input(transcript, STAGE_COMPLETE))
            try {
                reply(RecordType.ACTIVATION_COMPLETE.wire, complete)
            } finally {
                complete.fill(0)
            }
        }
    }

    /**
     * OTP2-CRY-019g: an activation record this session cannot verify (wrong length, missing
     * `ET`/recovery keys, wrong MAC) must not leave an incomplete record behind. The same rule
     * is used by the enrollment connection, so both paths behave identically.
     */
    private suspend fun rejectUnverifiable(): Nothing {
        eraseIncomplete()
        throw SessionReject()
    }

    /** Deletes only an incomplete record of this peer; an active record is never touched. */
    private suspend fun eraseIncomplete() {
        val peer = try {
            trust.peers().firstOrNull { it.installationId == peerId }
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (_: Exception) {
            return
        } ?: return
        if (peer.state == TrustState.ACTIVE) return
        try {
            trust.revoke(peerId)
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (_: Exception) {
            // The session still fails closed; a store failure leaves no usable record.
        }
    }

    /**
     * Applies a MAC-verified step through the repository (which verifies the same proof again via
     * [ProofRegistry]). A duplicate commit on an already committed record is a semantic no-op and
     * never reaches the store; the `ACTIVE` no-op is allowed only in `full_pending_peer` and is
     * the store's own 9c rule.
     */
    private suspend fun applyVerified(peer: TrustedPeer, step: ActivationStep, body: ByteArray): Boolean {
        val expected = if (step == ActivationStep.COMMIT) TrustState.PENDING else TrustState.COMMITTED_WAITING_ACK
        val fullPendingNoop = sessionClass == SessionClass.FULL_PENDING_PEER && peer.state == TrustState.ACTIVE
        val storeWrite = peer.state == expected || fullPendingNoop
        if (!storeWrite) {
            // OTP2-STA-010b step 1: a committed phone holds the state; only a re-send follows.
            return step == ActivationStep.COMMIT && peer.state == TrustState.COMMITTED_WAITING_ACK
        }
        proofs.register(sessionId, listOf(ActivationProof(peerId, step, body)))
        return try {
            trust.confirm(peerId, step, body.copyOf())
            true
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (_: Exception) {
            proofs.revoke(sessionId)
            false
        }
    }

    private fun input(transcript: ByteArray, stage: Byte): ByteArray = transcript + byteArrayOf(stage)

    private companion object {
        const val AUTHENTICATOR_BYTES = 32
        const val PEER_STATE_BELOW_ACTIVE = 0x02
        const val STAGE_PREPARE: Byte = 0x00
        const val STAGE_COMMIT: Byte = 0x01
        const val STAGE_COMPLETE: Byte = 0x02
        const val STAGE_ACK: Byte = 0x03
    }
}
