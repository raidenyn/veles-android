package me.nagaev.veles.delivery

import me.nagaev.veles.session.ApplicationHandler
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.SessionContext
import me.nagaev.veles.session.SessionReject

private const val INSTALLATION_ID_BYTES = 16
private const val ACK_BYTES = 32

/**
 * Answers `pull_request` with one record and checks `event_ack` (OTP2-REC-030 to 032a). A pull and
 * an ack remove nothing, so a lost answer is repaired by the next pull. Only the [forSession]
 * instance holds the installation id and serves records. Log lines hold no event content.
 */
internal class OtpPullHandler private constructor(
    private val installationId: () -> ByteArray,
    private val recent: suspend () -> DeliveryDecision,
    private val log: (String) -> Unit,
    private val sessionId: ByteArray?,
) : ApplicationHandler {
    constructor(
        installationId: () -> ByteArray,
        recent: suspend () -> DeliveryDecision,
        log: (String) -> Unit,
    ) : this(installationId, recent, log, null)

    override fun handles(type: Int): Boolean = type == RecordType.PULL_REQUEST.wire || type == RecordType.EVENT_ACK.wire

    override fun forSession(context: SessionContext): ApplicationHandler =
        OtpPullHandler(installationId, recent, log, installationId())

    override suspend fun handle(
        type: Int,
        body: ByteArray,
        reply: suspend (type: Int, body: ByteArray) -> Unit,
    ) {
        val id = sessionId?.takeIf { it.size == INSTALLATION_ID_BYTES } ?: throw SessionReject()
        when (type) {
            RecordType.PULL_REQUEST.wire -> pull(id, body, reply)
            RecordType.EVENT_ACK.wire -> acknowledge(id, body)
            else -> throw SessionReject()
        }
    }

    private suspend fun pull(
        id: ByteArray,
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
                reply(RecordType.PHONE_POLICY_STATE.wire, OtpRecordCodec.blockedReport(decision.policy, decision.state))
            }
            is DeliveryDecision.Eligible -> {
                log("pull eligible count=${decision.events.size}")
                val events = OtpRecordCodec.pullEvents(id, decision.events)
                reply(RecordType.PULL_EVENTS.wire, events)
                events.fill(0) // the engine has sealed its own copy
            }
        }
    }

    private fun acknowledge(id: ByteArray, body: ByteArray) {
        if (body.size != ACK_BYTES || !body.copyOf(INSTALLATION_ID_BYTES).contentEquals(id)) throw SessionReject()
        log("ack")
    }
}
