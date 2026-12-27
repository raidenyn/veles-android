package me.nagaev.veles.session

import androidx.annotation.VisibleForTesting
import kotlinx.coroutines.CancellationException
import me.nagaev.veles.trust.TrustEncoding
import java.math.BigInteger
import java.security.KeyPair
import java.security.MessageDigest
import java.security.interfaces.ECPublicKey

/**
 * Phone-role reconnect engine: bytes in, [SessionEffect]s out (veles-v1.md §11.3 phone rows).
 *
 * The engine is a pure state machine. Time, randomness, the identity signer and the trust
 * lookup are injected, and it performs no repository writes: the host owns `lastSeen`, applied
 * on the [SessionEffect.Authenticated] effect for the current connection generation.
 *
 * The phone signs the transcript before it sees the client signature, re-checks the trust
 * record immediately before sealing its `reconnect_confirm`, and only reports
 * [SessionEffect.Authenticated] once the peer's confirm has verified AND its own confirm has
 * completed with `ok` — whichever of the two finishes second.
 */
@Suppress("TooManyFunctions") // Handshake states, record opening/sealing, timers and authorization
class PhoneSessionEngine(
    localInstallationId: ByteArray,
    private val signer: IdentitySigner,
    private val lookup: PeerLookup,
    private val clock: () -> Long,
    private val ephemeral: () -> KeyPair = P256::generate,
    private val nonce: () -> ByteArray,
    private val handler: ApplicationHandler? = null,
) {
    private val localInstallationId: ByteArray = localInstallationId.copyOf()

    /**
     * Guards every post-suspension commit and the final teardown. A host may have to tear the
     * engine down from another thread while a suspended signer or lookup has not returned yet;
     * the lock makes teardown a final transition: a resumed operation either commits before
     * the erasure (and is then erased) or observes CLOSED and installs nothing.
     */
    private val finality = Any()

    /** The session-scoped handler, derived once the session id prefix is fixed. */
    @Volatile private var sessionHandler: ApplicationHandler? = handler

    @Volatile private var state = State.AWAITING_CLIENT_HELLO
    private var peerInstallationId: ByteArray? = null
    private var peerPublicKey: ByteArray? = null
    private var localRecord: PeerRecord? = null
    private var ephemeralKeyPair: KeyPair? = null
    private var localNonce: ByteArray? = null
    private var clientHello: ReconnectHello? = null
    private var rbase: ByteArray? = null
    private var phoneSignature: ByteArray? = null
    private var peerSignature: ByteArray? = null
    private var confirmInput: ByteArray? = null
    private var keys: ReconnectKeys? = null
    private var sessionIdPrefix: ByteArray? = null
    private var fixedClass: SessionClass? = null
    private var peerState = 0
    private var confirmToken: Long? = null
    private var confirmSendComplete = false
    private var peerConfirmVerified = false
    private var authenticated = false
    private var nextToken = 0L
    private var outboundSequence: ULong = 0uL
    private var inboundSequence: ULong = 0uL
    private var outboundExhausted = false
    private var inboundExhausted = false

    /** The requester's removal-pending guard (design D4, OTP2-REC-013). */
    private val removals = RemovalGuard()

    /** Pre-teardown counter snapshot, test-only (Task 10 counter observations). */
    private var inboundSequenceAtTeardown: ULong = 0uL
    private var outboundSequenceAtTeardown: ULong = 0uL
    private var lastActivityAt = 0L
    private var lastOutboundAt = 0L
    private var lastHeartbeatSentAt: Long? = null
    private val receivedHeartbeats: MutableMap<Direction, ArrayDeque<Long>> = mutableMapOf(
        Direction.CLIENT_TO_PHONE to ArrayDeque(),
        Direction.PHONE_TO_CLIENT to ArrayDeque(),
    )
    private var handshakeDeadlineAt = clock() + SessionLimits.HANDSHAKE_TIMEOUT_MS

    val isOpen: Boolean get() = state == State.OPEN

    /** Non-null only after [SessionEffect.Authenticated]. */
    val sessionClass: SessionClass? get() = fixedClass

    val peerId: ByteArray? get() = peerInstallationId

    @Suppress("ReturnCount", "TooGenericExceptionCaught") // Expiry first; a dependency failure fails closed.
    suspend fun onInbound(bytes: ByteArray): List<SessionEffect> {
        expiryFailure()?.let { return terminate(it) }
        if (state == State.CLOSED) return emptyList()
        if (exhausted()) return terminate(STAGE_SEQUENCE)
        if (state != State.AWAITING_CLIENT_HELLO && isHelloFrame(bytes)) return rejectPreAuth()
        return try {
            when (state) {
                State.AWAITING_CLIENT_HELLO -> onClientHello(bytes)
                State.AWAITING_CLIENT_SIGNATURE -> onClientSignature(bytes)
                State.AWAITING_PEER_CONFIRM -> onPeerConfirm(bytes)
                State.OPEN -> onProtectedRecord(bytes)
                State.CLOSED -> emptyList()
            }
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (_: SessionReject) {
            terminate(STAGE_DEPENDENCY)
        } catch (_: Exception) {
            terminate(STAGE_DEPENDENCY)
        }
    }

    @Suppress("ReturnCount") // Expiry first, then a foreign token and a failed send both fail closed.
    suspend fun onSendComplete(token: Long, ok: Boolean): List<SessionEffect> = synchronized(finality) {
        if (state == State.CLOSED) return emptyList()
        expiryFailure()?.let { return terminate(it) }
        if (exhausted()) return terminate(STAGE_SEQUENCE)
        if (authenticated) return emptyList()
        if (token != confirmToken) return emptyList()
        if (!ok) return terminate(STAGE_SEND_FAILED)
        confirmSendComplete = true
        if (!peerConfirmVerified) return emptyList()
        authenticate()
    }

    @Suppress("ReturnCount") // Expiry/exhaustion terminate; an early heartbeat and an error both short-circuit.
    suspend fun sendApplication(type: Int, body: ByteArray): List<SessionEffect> = synchronized(finality) {
        if (state != State.OPEN) throw SessionReject()
        expiryFailure()?.let { return terminate(it) }
        if (exhausted()) return terminate(STAGE_SEQUENCE)
        // OTP2-REC-013: after `removal_request`, any application send fails the session, so no
        // further record flows while the response is awaited.
        if (!removals.allowsSend()) return terminate(STAGE_AUTHORIZATION)
        val record = sealApplication(type, body) ?: return emptyList()
        if (type == RecordType.APP_ERROR.wire) {
            teardownInternal()
            return listOf(SessionEffect.Send(record), SessionEffect.Terminated(STAGE_APP_ERROR), SessionEffect.Close)
        }
        listOf(SessionEffect.Send(record))
    }

    /**
     * Sets the requester's removal-pending guard (design D4, OTP2-REC-013). The owner sets it
     * on this session only, immediately after it sealed `removal_request` and inside the same
     * serialized step, so no response can be processed before the guard is in place.
     */
    fun setRemovalPending(on: Boolean) = removals.setPending(on)

    /** Deadlines first, then the 60 s outbound-silence heartbeat (plan heartbeat driver). */
    suspend fun onTick(): List<SessionEffect> = synchronized(finality) {
        val now = clock()
        if (state == State.CLOSED) return emptyList()
        expiryFailure(now)?.let { return terminate(it) }
        if (exhausted()) return terminate(STAGE_SEQUENCE)
        when (state) {
            State.CLOSED -> emptyList()
            State.AWAITING_CLIENT_HELLO,
            State.AWAITING_CLIENT_SIGNATURE,
            State.AWAITING_PEER_CONFIRM,
            -> handshakeTick(now)
            State.OPEN -> openTick(now)
        }
    }

    fun teardown() = teardownInternal()

    /**
     * Test-only counter seam (plan Task 10 conformance runner): positions the next expected
     * inbound sequence and the next outbound sequence without advancing the handshake.
     */
    @VisibleForTesting
    fun seekSequences(rx: ULong, tx: ULong) {
        inboundSequence = rx
        outboundSequence = tx
        inboundExhausted = false
        outboundExhausted = false
    }

    /** Test-only read of the next expected inbound sequence (Task 10 effect observations). */
    @VisibleForTesting
    val inboundSequenceForTest: ULong get() = inboundSequence

    /** Test-only read of the next outbound sequence. */
    @VisibleForTesting
    val outboundSequenceForTest: ULong get() = outboundSequence

    /** Test-only read of the inbound sequence at the final teardown, before it is zeroed. */
    @VisibleForTesting
    val inboundSequenceAtTeardownForTest: ULong get() = inboundSequenceAtTeardown

    /** Test-only read of the outbound sequence at the final teardown, before it is zeroed. */
    @VisibleForTesting
    val outboundSequenceAtTeardownForTest: ULong get() = outboundSequenceAtTeardown

    /** Test-only OTP2-STA-015 erasure observation: final state with no key material left. */
    @VisibleForTesting
    val keysErasedForTest: Boolean get() = state == State.CLOSED && keys == null

    /**
     * Test-only OTP2-CRY-019f observation: the live recovery holder of the derived keys. It is
     * the same holder the session context carries for a non-full class, so a test can take it
     * before the gate and assert its bytes are zeroed once the class resolves to `full`.
     */
    @VisibleForTesting
    val recoveryKeysForTest: RecoveryKeys? get() = keys?.recovery

    @VisibleForTesting
    val ephemeralKeyPairForTest: KeyPair? get() = ephemeralKeyPair

    @Suppress("ReturnCount") // Each validation failure rejects before any state is applied.
    private suspend fun onClientHello(bytes: ByteArray): List<SessionEffect> {
        val frame = decodeFrame(bytes) ?: return rejectPreAuth()
        if (frame.first != FrameType.RECONNECT_HELLO.wire) return rejectPreAuth()
        val hello = decodeClientHello(frame.second) ?: return rejectPreAuth()
        val found = lookup.find(hello.installationId)
        abandoned(State.AWAITING_CLIENT_HELLO)?.let { return it }
        val record = found ?: return rejectPreAuth()
        val keyPair = ephemeral()
        val localNonceValue = nonce()
        val phoneHelloPayload = try {
            ReconnectHello(
                localInstallationId,
                point(keyPair),
                localNonceValue,
                Role.PHONE,
                ReconnectHello.LOCAL_CAPS.copyOf(),
            ).encode()
        } catch (_: SessionReject) {
            return rejectPreAuth()
        }
        val transcript = ReconnectKeySchedule.rbase(phoneHelloPayload, frame.second)
        // Held by the engine before the signer suspends, so that a teardown drops it (design D1).
        synchronized(finality) { if (state != State.CLOSED) ephemeralKeyPair = keyPair }
        val signature = try {
            EcdsaP1363.normalizeLowS(EcdsaP1363.fromDer(signer.signDer(transcript)))
        } catch (_: SessionReject) {
            return rejectPreAuth()
        }
        // The signer is suspending: it may finish after the deadline or after teardown.
        abandoned(State.AWAITING_CLIENT_HELLO)?.let { return it }
        val committed = synchronized(finality) {
            if (state != State.AWAITING_CLIENT_HELLO) {
                false
            } else {
                peerInstallationId = hello.installationId.copyOf()
                peerPublicKey = record.identityPublicKey.copyOf()
                localRecord = record
                ephemeralKeyPair = keyPair
                localNonce = localNonceValue.copyOf()
                clientHello = hello
                rbase = transcript
                phoneSignature = signature
                state = State.AWAITING_CLIENT_SIGNATURE
                handshakeDeadlineAt = clock() + SessionLimits.HANDSHAKE_TIMEOUT_MS
                true
            }
        }
        if (!committed) return emptyList()
        return listOf(
            sendFrame(FrameType.RECONNECT_HELLO.wire, phoneHelloPayload),
            sendFrame(FrameType.RECONNECT_SIGNATURE.wire, SignatureFrame(Role.PHONE, signature).encode()),
        )
    }

    @Suppress("ReturnCount") // Each validation failure rejects before any key is derived.
    private suspend fun onClientSignature(bytes: ByteArray): List<SessionEffect> {
        val frame = decodeFrame(bytes) ?: return rejectPreAuth()
        if (frame.first != FrameType.RECONNECT_SIGNATURE.wire) return rejectPreAuth()
        val signature = decodeSignature(frame.second) ?: return rejectPreAuth()
        val peerKey = peerPublicKey ?: return rejectPreAuth()
        val transcript = rbase ?: return rejectPreAuth()
        if (!verifySignature(peerKey, transcript, signature)) return rejectPreAuth()

        val installationId = peerInstallationId ?: return rejectPreAuth()
        val current = lookup.find(installationId)
        abandoned(State.AWAITING_CLIENT_SIGNATURE)?.let { return it }
        if (current == null) return rejectPreAuth()
        if (!current.identityPublicKey.contentEquals(peerKey)) return rejectPreAuth()
        val hello = clientHello ?: return rejectPreAuth()
        val keyPair = ephemeralKeyPair ?: return rejectPreAuth()
        val localNonceValue = localNonce ?: return rejectPreAuth()
        val ownSignature = phoneSignature ?: return rejectPreAuth()
        val derived = deriveKeys(keyPair, hello, localNonceValue, current.et) ?: return rejectPreAuth()

        val input = ReconnectKeySchedule.confirmInput(transcript, ownSignature, signature)
        val ownState = if (current.state == LocalRecordState.ACTIVE) PEER_STATE_ACTIVE else PEER_STATE_BELOW_ACTIVE
        val body = ReconnectKeySchedule.confirmation(derived.phoneConfirmKey, input) + byteArrayOf(ownState.toByte())
        val prefix = derived.sessionId.copyOfRange(0, SESSION_PREFIX_BYTES)
        val effects = installSignatureKeys(derived, prefix, input, signature, current, body)
        if (effects.isEmpty()) derived.erase()
        return effects
    }

    /**
     * The key install is a final commit: teardown either precedes it (and this refuses) or
     * follows it (and erases everything it installed).
     */
    @Suppress("ReturnCount") // Teardown, sealing failure and success are three distinct outcomes.
    private fun installSignatureKeys(
        derived: ReconnectKeys,
        prefix: ByteArray,
        input: ByteArray,
        signature: ByteArray,
        current: PeerRecord,
        body: ByteArray,
    ): List<SessionEffect> = synchronized(finality) {
        if (state != State.AWAITING_CLIENT_SIGNATURE) return emptyList()
        val record = try {
            sealConfirm(derived, prefix, body)
        } catch (_: SessionReject) {
            null
        }
        if (record == null) {
            derived.erase()
            return rejectPreAuth()
        }
        keys = derived
        sessionIdPrefix = prefix
        confirmInput = input
        peerSignature = signature
        localRecord = current
        confirmSendComplete = false
        confirmToken = nextToken
        nextToken += 1
        outboundSequence = CONFIRM_SEQUENCE + 1uL
        lastOutboundAt = clock()
        state = State.AWAITING_PEER_CONFIRM
        handshakeDeadlineAt = clock() + SessionLimits.HANDSHAKE_TIMEOUT_MS
        listOf(SessionEffect.Send(record, confirmToken))
    }

    @Suppress("ReturnCount") // Fail closed on every record, type or confirmation failure.
    private suspend fun onPeerConfirm(bytes: ByteArray): List<SessionEffect> = synchronized(finality) {
        if (state == State.CLOSED) return emptyList()
        if (isPreAuthFrame(bytes)) return terminate(STAGE_UNEXPECTED_FRAME)
        val open = keys ?: return terminate(STAGE_RECORD_INVALID)
        val prefix = sessionIdPrefix ?: return terminate(STAGE_RECORD_INVALID)
        val opened = try {
            RecordCodec.open(open.c2pKey, open.c2pPrefix, prefix, Direction.CLIENT_TO_PHONE, inboundSequence, bytes)
        } catch (_: SessionReject) {
            return terminate(STAGE_RECORD_INVALID)
        }
        lastActivityAt = clock()
        if (opened.type != RecordType.RECONNECT_CONFIRM.wire) return terminate(STAGE_CONFIRM_REQUIRED)
        val confirmedPeerState = peerStateOf(opened.body) ?: return terminate(STAGE_CONFIRM_INVALID)

        peerState = confirmedPeerState
        peerConfirmVerified = true
        inboundSequence = CONFIRM_SEQUENCE + 1uL
        if (!confirmSendComplete) return emptyList()
        authenticate()
    }

    @Suppress("ReturnCount") // Every record rejection ends the session without delivering anything.
    private suspend fun onProtectedRecord(bytes: ByteArray): List<SessionEffect> {
        // The record opening and sequence update are a final commit; the handler (which may
        // suspend) runs outside the lock.
        val opened = synchronized(finality) {
            if (state == State.CLOSED) return emptyList()
            if (isPreAuthFrame(bytes)) return terminate(STAGE_UNEXPECTED_FRAME)
            val open = keys ?: return terminate(STAGE_RECORD_INVALID)
            val prefix = sessionIdPrefix ?: return terminate(STAGE_RECORD_INVALID)
            val decoded = try {
                RecordCodec.open(open.c2pKey, open.c2pPrefix, prefix, Direction.CLIENT_TO_PHONE, inboundSequence, bytes)
            } catch (_: SessionReject) {
                return terminate(STAGE_RECORD_INVALID)
            }
            lastActivityAt = clock()
            if (decoded.sequence == SessionLimits.SEQUENCE_MAX) {
                inboundExhausted = true
            } else {
                inboundSequence = decoded.sequence + 1uL
            }
            decoded
        }
        return deliver(opened)
    }

    @Suppress("ReturnCount", "TooGenericExceptionCaught") // Terminal errors, teardown and handler failures all end.
    private suspend fun deliver(opened: OpenedRecord): List<SessionEffect> {
        if (opened.type == RecordType.APP_ERROR.wire) return terminate(STAGE_APP_ERROR)
        if (opened.type == RecordType.APP_HEARTBEAT.wire) {
            return heartbeatReceived(Direction.CLIENT_TO_PHONE, clock())
        }
        // OTP2-REC-013 requester fencing: while a response is awaited only that response may
        // arrive (the allowed heartbeat and app_error returned above). Without the mark, a
        // response is a protocol violation. Either way the session ends and nothing is deleted.
        if (!removals.accepts(opened.type) || !classAllows(opened.type, Direction.CLIENT_TO_PHONE)) {
            return terminate(STAGE_AUTHORIZATION)
        }
        val applicationHandler = sessionHandler ?: return terminateUnhandled()
        if (!applicationHandler.handles(opened.type)) return terminateUnhandled()
        val replies = mutableListOf<SessionEffect>()
        var terminalError = false
        var closeAfterReply = false
        try {
            applicationHandler.handle(opened.type, opened.body) { replyType, replyBody ->
                if (terminalError) return@handle
                val record = sealApplication(replyType, replyBody) ?: return@handle
                replies += SessionEffect.Send(record)
                terminalError = replyType == RecordType.APP_ERROR.wire
            }
            // Design D4: the handler must not tear the session down itself; it asks for the
            // reply-then-close outcome and the engine performs the terminal transition.
            closeAfterReply = applicationHandler.closeAfterReply(opened.type)
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (_: SessionReject) {
            return terminalReplyOrTerminate(replies, terminalError, STAGE_AUTHORIZATION)
        } catch (_: Exception) {
            return terminalReplyOrTerminate(replies, terminalError, STAGE_DEPENDENCY)
        }
        // A handler is suspending: it may return after teardown or after the idle deadline.
        if (state == State.CLOSED) return afterTeardown(closeAfterReply, opened.type)
        if (terminalError || closeAfterReply) {
            teardownInternal()
            return replies + listOf(SessionEffect.Terminated(terminalStage(terminalError, opened.type)), SessionEffect.Close)
        }
        expiryFailure()?.let { return terminate(it) }
        return listOf(SessionEffect.Deliver(opened.type, opened.body)) + replies
    }

    /**
     * A handler that succeeded and asked to close after a teardown from outside, such as a removal
     * that both sides confirmed: only its terminal stage is reported; the replies are dropped.
     */
    private fun afterTeardown(closeAfterReply: Boolean, type: Int): List<SessionEffect> =
        if (closeAfterReply) listOf(SessionEffect.Terminated(terminalStage(false, type))) else emptyList()

    /**
     * Keeps an already-sealed terminal `app_error` when the handler also fails afterwards.
     * A handler that throws after an external teardown must not resurrect buffered records.
     */
    private fun terminalReplyOrTerminate(
        replies: List<SessionEffect>,
        terminalError: Boolean,
        fallback: String,
    ): List<SessionEffect> {
        if (state == State.CLOSED) return emptyList()
        if (!terminalError) return terminate(fallback)
        teardownInternal()
        return replies + listOf(SessionEffect.Terminated(STAGE_APP_ERROR), SessionEffect.Close)
    }

    /** §11.4 unhandled authorized record: a sealed `app_error` `protocol_violation`, then close. */
    private fun terminateUnhandled(): List<SessionEffect> {
        val error = try {
            sealApplication(
                RecordType.APP_ERROR.wire,
                appErrorBody(AppErrorCode.PROTOCOL_VIOLATION),
            )
        } catch (_: SessionReject) {
            return terminate(STAGE_UNHANDLED)
        } ?: return terminate(STAGE_UNHANDLED)
        teardownInternal()
        return listOf(SessionEffect.Send(error), SessionEffect.Terminated(STAGE_UNHANDLED), SessionEffect.Close)
    }

    /** OTP2-REC-034: the fifth heartbeat in a rolling 60 s window in one direction ends it. */
    private fun heartbeatReceived(direction: Direction, now: Long): List<SessionEffect> = synchronized(finality) {
        if (state == State.CLOSED) return emptyList()
        val times = receivedHeartbeats.getValue(direction)
        while (times.isNotEmpty() && now - times.first() >= SessionLimits.HEARTBEAT_WINDOW_MS) {
            times.removeFirst()
        }
        if (times.size >= SessionLimits.HEARTBEAT_TERMINATE_THRESHOLD) return terminate(STAGE_HEARTBEAT)
        times.addLast(now)
        return emptyList()
    }

    @Suppress("ReturnCount") // Expiry is checked before generating a heartbeat.
    private fun openTick(now: Long): List<SessionEffect> {
        if (now - lastActivityAt >= SessionLimits.IDLE_TIMEOUT_MS) return terminate(STAGE_IDLE)
        if (now - lastOutboundAt < HEARTBEAT_SILENCE_MS) return emptyList()
        val record = try {
            sealApplication(RecordType.APP_HEARTBEAT.wire, ByteArray(0))
        } catch (_: SessionReject) {
            return terminate(STAGE_HEARTBEAT)
        } ?: return emptyList()
        return listOf(SessionEffect.Send(record))
    }

    private fun handshakeTick(now: Long): List<SessionEffect> {
        if (now >= handshakeDeadlineAt) return terminate(STAGE_HANDSHAKE_TIMEOUT)
        return emptyList()
    }

    private fun sealConfirm(derived: ReconnectKeys, prefix: ByteArray, body: ByteArray): ByteArray = RecordCodec.seal(
        derived.p2cKey,
        derived.p2cPrefix,
        prefix,
        Direction.PHONE_TO_CLIENT,
        RecordType.RECONNECT_CONFIRM.wire,
        CONFIRM_SEQUENCE,
        body,
    )

    /**
     * Seals one outbound application record. The single heartbeat-spacing gate lives here so
     * every path — direct sends, ticks and handler replies — ignores an early heartbeat without
     * reserving a sequence. A null result means "nothing was sent".
     */
    @Suppress("ThrowsCount") // One generic rejection for every §7.3/§11.4 authorization failure.
    private fun sealApplication(type: Int, body: ByteArray): ByteArray? = synchronized(finality) {
        // After an external teardown there is no one to answer; a running handler still finishes.
        if (state == State.CLOSED) return null
        if (outboundExhausted || !classAllows(type, Direction.PHONE_TO_CLIENT)) throw SessionReject()
        val now = clock()
        if (type == RecordType.APP_HEARTBEAT.wire && heartbeatSendTooEarly(now)) return null
        val open = keys ?: throw SessionReject()
        val prefix = sessionIdPrefix ?: throw SessionReject()
        val sequence = outboundSequence
        val record = RecordCodec.seal(
            open.p2cKey,
            open.p2cPrefix,
            prefix,
            Direction.PHONE_TO_CLIENT,
            type,
            sequence,
            body,
        )
        if (sequence == SessionLimits.SEQUENCE_MAX) {
            outboundExhausted = true
        } else {
            outboundSequence = sequence + 1uL
        }
        lastOutboundAt = now
        if (type == RecordType.APP_HEARTBEAT.wire) lastHeartbeatSentAt = now
        if (state == State.OPEN) lastActivityAt = now
        return record
    }

    /** False for the handshake's own confirm record, and for every type while no class is fixed. */
    private fun classAllows(type: Int, direction: Direction): Boolean {
        if (type == RecordType.RECONNECT_CONFIRM.wire) return false
        val cls = fixedClass ?: return false
        return RecordPolicy.authorized(type, direction, cls)
    }

    private fun heartbeatSendTooEarly(now: Long): Boolean {
        val last = lastHeartbeatSentAt ?: return false
        return now - last < SessionLimits.HEARTBEAT_MIN_INTERVAL_MS
    }

    private fun appErrorBody(code: AppErrorCode): ByteArray = byteArrayOf(code.wire.toByte(), 0, 0)

    @Suppress("ReturnCount") // Both gate halves must be present before the class is fixed.
    private fun authenticate(): List<SessionEffect> = synchronized(finality) {
        if (state == State.CLOSED) return emptyList()
        if (authenticated) return emptyList()
        val record = localRecord ?: return terminate(STAGE_RECORD_INVALID)
        val installationId = peerInstallationId ?: return terminate(STAGE_RECORD_INVALID)
        val prefix = sessionIdPrefix ?: return terminate(STAGE_RECORD_INVALID)
        val cls = selectClass(record, peerState)
        fixedClass = cls
        // OTP2-CRY-019f: the class is only fixed here, so a `full` session erases the recovery
        // keys it derived at the handshake. Every other class keeps them for its activation rows.
        if (cls == SessionClass.FULL) keys?.recovery?.erase()
        authenticated = true
        state = State.OPEN
        lastActivityAt = clock()
        sessionHandler = handler?.forSession(sessionContext(cls, installationId, prefix, record))
        // OTP2-STA-010b steps 0/5: the context is fixed, but the owner sends these after the
        // effect; computing the MAC here keeps the send out of the finality monitor.
        val unprompted = try {
            sessionHandler?.unprompted().orEmpty()
        } catch (_: Exception) {
            return terminate(STAGE_DEPENDENCY)
        }
        listOf(SessionEffect.Authenticated(cls, installationId.copyOf(), prefix.copyOf(), unprompted))
    }

    /**
     * OTP-10 plan 9b: the fixed session facts a handler may need. The recovery holder is shared
     * with the engine's live keys for every non-full class; a full session hands out null
     * because its holder has just been erased.
     */
    private fun sessionContext(
        cls: SessionClass,
        installationId: ByteArray,
        prefix: ByteArray,
        record: PeerRecord,
    ): SessionContext = SessionContext(
        sessionIdPrefix = prefix.copyOf(),
        sessionClass = cls,
        peerId = TrustEncoding.hex(installationId),
        et = record.et?.copyOf(),
        peerState = peerState,
        recovery = if (cls == SessionClass.FULL) null else keys?.recovery,
    )

    private fun selectClass(record: PeerRecord, confirmedPeerState: Int): SessionClass = when (record.state) {
        LocalRecordState.ACTIVE ->
            if (confirmedPeerState == PEER_STATE_ACTIVE) SessionClass.FULL else SessionClass.FULL_PENDING_PEER
        LocalRecordState.PENDING, LocalRecordState.COMMITTED_WAITING_ACK -> SessionClass.ACTIVATION_RECOVERY
    }

    @Suppress("ReturnCount") // A malformed confirmation yields no peer state.
    private fun peerStateOf(body: ByteArray): Int? {
        if (body.size != CONFIRM_BODY_BYTES) return null
        val open = keys ?: return null
        val input = confirmInput ?: return null
        val expected = ReconnectKeySchedule.confirmation(open.clientConfirmKey, input)
        if (!MessageDigest.isEqual(expected, body.copyOfRange(0, HASH_BYTES))) return null
        val stateByte = body[HASH_BYTES].toInt() and U8_MASK
        return stateByte.takeIf { it == PEER_STATE_ACTIVE || it == PEER_STATE_BELOW_ACTIVE }
    }

    private fun deriveKeys(
        keyPair: KeyPair,
        hello: ReconnectHello,
        localNonceValue: ByteArray,
        et: ByteArray?,
    ): ReconnectKeys? {
        val shared = try {
            P256.ecdhX(keyPair.private, hello.ephemeralPublicKey)
        } catch (_: SessionReject) {
            return null
        }
        return try {
            ReconnectKeySchedule.derive(shared, localNonceValue, hello.nonce, et)
        } catch (_: SessionReject) {
            null
        } finally {
            shared.fill(0)
        }
    }

    private fun verifySignature(publicKey: ByteArray, transcript: ByteArray, signature: ByteArray): Boolean = try {
        EcdsaP1363.requireValid(publicKey, transcript, signature)
        true
    } catch (_: SessionReject) {
        false
    }

    private fun decodeFrame(bytes: ByteArray): Pair<Int, ByteArray>? = try {
        PreAuthCodec.decode(bytes)
    } catch (_: SessionReject) {
        null
    }

    private fun decodeClientHello(payload: ByteArray): ReconnectHello? = try {
        ReconnectHello.decode(payload, Role.CLIENT)
    } catch (_: SessionReject) {
        null
    }

    private fun decodeSignature(payload: ByteArray): ByteArray? = try {
        SignatureFrame.decode(payload, Role.CLIENT).signature
    } catch (_: SessionReject) {
        null
    }

    private fun sendFrame(type: Int, payload: ByteArray): SessionEffect.Send = SessionEffect.Send(PreAuthCodec.encode(type, payload))

    private fun isPreAuthFrame(bytes: ByteArray): Boolean = bytes.isNotEmpty() && FrameType.fromWire(bytes[0].toInt() and U8_MASK) != null

    @Suppress("MaxLineLength") // ktlint keeps this expression body on one line.
    private fun isHelloFrame(bytes: ByteArray): Boolean = bytes.isNotEmpty() && (bytes[0].toInt() and U8_MASK) == FrameType.RECONNECT_HELLO.wire

    /** Plan "expiry first": evaluated before any inbound event or send completion is processed. */
    private fun expiryFailure(now: Long = clock()): String? = when (state) {
        State.AWAITING_CLIENT_HELLO,
        State.AWAITING_CLIENT_SIGNATURE,
        State.AWAITING_PEER_CONFIRM,
        -> STAGE_HANDSHAKE_TIMEOUT.takeIf { now >= handshakeDeadlineAt }
        State.OPEN -> STAGE_IDLE.takeIf { now - lastActivityAt >= SessionLimits.IDLE_TIMEOUT_MS }
        State.CLOSED -> null
    }

    private fun exhausted(): Boolean = inboundExhausted || outboundExhausted

    /**
     * Post-suspension guard for the handshake: a suspended lookup or signer may return after the
     * wait state expired or after teardown. Closed input is ignored; a changed state fails closed
     * and an expired deadline terminates. Returns null while the original wait state is live.
     */
    private fun abandoned(expected: State): List<SessionEffect>? = when {
        state == State.CLOSED -> emptyList()
        state != expected -> terminate(STAGE_UNEXPECTED_FRAME)
        else -> expiryFailure()?.let { terminate(it) }
    }

    private fun point(keyPair: KeyPair): ByteArray {
        val publicKey = keyPair.public as? ECPublicKey ?: throw SessionReject()
        val point = ByteArray(POINT_BYTES)
        point[0] = UNCOMPRESSED_TAG.toByte()
        coordinate(publicKey.w.affineX).copyInto(point, 1)
        coordinate(publicKey.w.affineY).copyInto(point, 1 + COORDINATE_BYTES)
        return point
    }

    private fun coordinate(value: BigInteger): ByteArray {
        val raw = value.toByteArray()
        return when {
            raw.size == COORDINATE_BYTES -> raw
            raw.size > COORDINATE_BYTES -> raw.copyOfRange(raw.size - COORDINATE_BYTES, raw.size)
            else -> ByteArray(COORDINATE_BYTES - raw.size) + raw
        }
    }

    private fun rejectPreAuth(): List<SessionEffect> {
        val frame = PreAuthCodec.encode(FrameType.PREAUTH_REJECT.wire, ByteArray(0))
        teardownInternal()
        return listOf(SessionEffect.Send(frame), SessionEffect.Close)
    }

    private fun terminate(reason: String): List<SessionEffect> {
        teardownInternal()
        return listOf(SessionEffect.Terminated(reason), SessionEffect.Close)
    }

    /**
     * Idempotent final transition. A concurrent caller (the host's shutdown path) may reach this
     * while a suspended operation has not returned; the lock linearizes the erasure against
     * that operation's post-suspension commit, which re-checks [state] inside the same lock.
     */
    private fun teardownInternal() {
        synchronized(finality) {
            if (state == State.CLOSED) return
            inboundSequenceAtTeardown = inboundSequence
            outboundSequenceAtTeardown = outboundSequence
            eraseAll()
            state = State.CLOSED
        }
    }

    /** One explicit erasure list, easier to audit than scattered setters. */
    private fun eraseAll() {
        keys?.erase()
        keys = null
        // JCA's ECPrivateKey exposes the scalar only as an immutable BigInteger, so the plan-fixed
        // `ephemeral: () -> KeyPair` injection cannot be zeroed in place; dropping the reference is
        // the erasure available here. Every engine-owned byte array below is zeroed explicitly.
        ephemeralKeyPair = null
        localNonce?.fill(0)
        localNonce = null
        clientHello = null
        rbase?.fill(0)
        rbase = null
        phoneSignature?.fill(0)
        phoneSignature = null
        peerSignature?.fill(0)
        peerSignature = null
        confirmInput?.fill(0)
        confirmInput = null
        sessionIdPrefix?.fill(0)
        sessionIdPrefix = null
        localRecord = null
        peerInstallationId = null
        peerPublicKey = null
        confirmToken = null
        confirmSendComplete = false
        peerConfirmVerified = false
        authenticated = false
        fixedClass = null
        peerState = 0
        nextToken = 0L
        outboundSequence = 0uL
        inboundSequence = 0uL
        outboundExhausted = false
        inboundExhausted = false
        removals.reset()
        lastActivityAt = 0L
        lastOutboundAt = 0L
        lastHeartbeatSentAt = null
        receivedHeartbeats.values.forEach { it.clear() }
        handshakeDeadlineAt = 0L
        sessionHandler = null
    }

    private enum class State { AWAITING_CLIENT_HELLO, AWAITING_CLIENT_SIGNATURE, AWAITING_PEER_CONFIRM, OPEN, CLOSED }

    companion object {
        /**
         * The terminal stage reported when a removal record ended the session (design D4, ruling
         * R6). The session host maps exactly this stage to the removal outcome `REMOVED`.
         */
        const val STAGE_REMOVAL = "removal"

        /** Plan heartbeat driver: emit `app_heartbeat` after 60 s with no outbound record. */
        private const val HEARTBEAT_SILENCE_MS = 60_000L
        private const val CONFIRM_BODY_BYTES = 33
        private const val HASH_BYTES = 32
        private const val COORDINATE_BYTES = 32
        private const val POINT_BYTES = 65
        private const val SESSION_PREFIX_BYTES = 8
        private const val UNCOMPRESSED_TAG = 0x04
        private const val U8_MASK = 0xFF
        private const val PEER_STATE_ACTIVE = 0x01
        private const val PEER_STATE_BELOW_ACTIVE = 0x02
        private const val CONFIRM_SEQUENCE: ULong = 0uL

        private const val STAGE_UNEXPECTED_FRAME = "unexpected_frame"
        private const val STAGE_RECORD_INVALID = "record_invalid"
        private const val STAGE_CONFIRM_REQUIRED = "confirm_required"
        private const val STAGE_CONFIRM_INVALID = "confirm_invalid"
        private const val STAGE_SEND_FAILED = "send_failed"
        private const val STAGE_HANDSHAKE_TIMEOUT = "handshake_timeout"
        private const val STAGE_IDLE = "idle"
        private const val STAGE_HEARTBEAT = "heartbeat"
        private const val STAGE_APP_ERROR = "app_error"
        private const val STAGE_AUTHORIZATION = "authorization"
        private const val STAGE_UNHANDLED = "unhandled"
        private const val STAGE_SEQUENCE = "sequence"
        private const val STAGE_DEPENDENCY = "dependency"

        /** The handler asked for the reply-then-close outcome (design D4). */
        private const val STAGE_CLOSE_AFTER_REPLY = "close_after_reply"

        /**
         * Design D4/R6: a removal record type has its own terminal stage, so the owner can tell
         * a mutual removal from any other close-after-reply handler.
         */
        private fun terminalStage(terminalError: Boolean, type: Int): String = when {
            terminalError -> STAGE_APP_ERROR
            isRemovalRecord(type) -> STAGE_REMOVAL
            else -> STAGE_CLOSE_AFTER_REPLY
        }
    }
}
