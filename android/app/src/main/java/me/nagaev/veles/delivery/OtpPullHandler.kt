package me.nagaev.veles.delivery

import me.nagaev.veles.session.ApplicationHandler
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.SessionContext
import me.nagaev.veles.session.SessionReject

private const val INSTALLATION_ID_BYTES = 16
private const val ACK_BYTES = 32

/** What the pull path tells the push path about one session. */
internal interface PullObserver {
    fun acknowledged(sessionId: String, eventId: String)

    /** A pull was answered with a blocked policy report. */
    fun blocked(sessionId: String)
}

/**
 * Answers `pull_request` with one record and checks `event_ack` (OTP2-REC-030 to 032a). A pull and
 * an ack remove nothing, so a lost answer is repaired by the next pull. Only the [forSession]
 * instance holds the installation id and serves records. Log lines hold no event content.
 */
internal class OtpPullHandler private constructor(
    private val installationId: () -> ByteArray,
    private val recent: suspend () -> DeliveryDecision,
    private val observer: PullObserver,
    private val log: (String) -> Unit,
    private val session: Session?,
) : ApplicationHandler {
    private class Session(val installationId: ByteArray, val id: String)

    constructor(
        installationId: () -> ByteArray,
        recent: suspend () -> DeliveryDecision,
        observer: PullObserver,
        log: (String) -> Unit,
    ) : this(installationId, recent, observer, log, null)

    override fun handles(type: Int): Boolean = type == RecordType.PULL_REQUEST.wire || type == RecordType.EVENT_ACK.wire

    override fun forSession(context: SessionContext): ApplicationHandler {
        val session = Session(installationId(), context.sessionIdPrefix.toHex())
        return OtpPullHandler(installationId, recent, observer, log, session)
    }

    override suspend fun handle(
        type: Int,
        body: ByteArray,
        reply: suspend (type: Int, body: ByteArray) -> Unit,
    ) {
        val current = session?.takeIf { it.installationId.size == INSTALLATION_ID_BYTES } ?: throw SessionReject()
        when (type) {
            RecordType.PULL_REQUEST.wire -> pull(current, body, reply)
            RecordType.EVENT_ACK.wire -> acknowledge(current, body)
            else -> throw SessionReject()
        }
    }

    private suspend fun pull(
        current: Session,
        body: ByteArray,
        reply: suspend (type: Int, body: ByteArray) -> Unit,
    ) {
        if (body.isNotEmpty()) throw SessionReject()
        when (val decision = recent()) {
            DeliveryDecision.Disabled -> {
                log("pull disabled")
                throw SessionReject()
            }
            is DeliveryDecision.Blocked -> {
                log("pull blocked policy=${decision.policy.name.lowercase()}")
                observer.blocked(current.id)
                reply(RecordType.PHONE_POLICY_STATE.wire, OtpRecordCodec.blockedReport(decision.policy, decision.state))
            }
            is DeliveryDecision.Eligible -> {
                log("pull eligible count=${decision.events.size}")
                val events = OtpRecordCodec.pullEvents(current.installationId, decision.events)
                reply(RecordType.PULL_EVENTS.wire, events)
                events.fill(0) // the engine has sealed its own copy
            }
        }
    }

    private fun acknowledge(current: Session, body: ByteArray) {
        if (body.size != ACK_BYTES || !body.copyOf(INSTALLATION_ID_BYTES).contentEquals(current.installationId)) {
            throw SessionReject()
        }
        log("ack")
        observer.acknowledged(current.id, body.copyOfRange(INSTALLATION_ID_BYTES, ACK_BYTES).toHex())
    }

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
}
