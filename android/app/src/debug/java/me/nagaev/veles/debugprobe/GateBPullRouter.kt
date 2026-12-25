package me.nagaev.veles.debugprobe

import me.nagaev.veles.session.ApplicationHandler
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.SessionContext
import me.nagaev.veles.session.SessionReject

private const val INSTALLATION_ID_BYTES = 16
private const val ACK_BYTES = 32

/**
 * Debug-only Gate B pull router (OTP-12 design D5, spec "One responder per pull"): while the
 * fixture is armed it answers `pull_request` with the fixture's history and production delivery
 * stays silent; otherwise production delivery answers. The mode is read once per pull, so a change
 * after the engine's `handles` check can never leave a pull unanswered or answered twice.
 *
 * An `event_ack` with the fixture's installation id and an event id the fixture owns is logged by
 * the fixture. Every other one goes to production delivery, which judges the installation id: the
 * fixture keeps the id from the service start, and an identity reset changes it while the service
 * runs. Each pull logs the component that answered it.
 */
internal class GateBPullRouter(
    private val delivery: ApplicationHandler,
    private val fixture: GateBFixture,
    private val mode: () -> Boolean = { fixture.armed },
    private val log: (String) -> Unit = {},
) : ApplicationHandler {
    override fun handles(type: Int): Boolean = type == RecordType.PULL_REQUEST.wire || type == RecordType.EVENT_ACK.wire

    override suspend fun handle(
        type: Int,
        body: ByteArray,
        reply: suspend (type: Int, body: ByteArray) -> Unit,
    ) {
        when (type) {
            RecordType.PULL_REQUEST.wire -> pull(body, reply)
            RecordType.EVENT_ACK.wire -> acknowledge(body)
            else -> throw SessionReject()
        }
    }

    override fun forSession(context: SessionContext): ApplicationHandler = GateBPullRouter(
        delivery = delivery.forSession(context),
        fixture = fixture,
        mode = mode,
        log = log,
    )

    private suspend fun pull(body: ByteArray, reply: suspend (type: Int, body: ByteArray) -> Unit) {
        // The single mode read: the component chosen here is the only one that answers.
        if (mode()) {
            // OTP2-REC-031: `pull_request` has an empty body; the fixture refuses anything else.
            if (body.isNotEmpty()) throw SessionReject()
            log(PULL_ANSWERED_FIXTURE)
            reply(RecordType.PULL_EVENTS.wire, fixture.pullBody())
        } else {
            log(PULL_ANSWERED_BUFFER)
            delivery.handle(RecordType.PULL_REQUEST.wire, body, reply)
        }
    }

    private suspend fun acknowledge(body: ByteArray) {
        if (body.size != ACK_BYTES) throw SessionReject()
        val ownInstallation = body.copyOf(INSTALLATION_ID_BYTES).contentEquals(fixture.installationId())
        // The fixture logs an owned acknowledgement itself, so it is never answered twice.
        if (!ownInstallation || !fixture.acknowledge(body.copyOfRange(INSTALLATION_ID_BYTES, ACK_BYTES))) {
            delivery.handle(RecordType.EVENT_ACK.wire, body) { _, _ -> }
        }
    }

    private companion object {
        private const val PULL_ANSWERED_FIXTURE = "pull answered=fixture"
        private const val PULL_ANSWERED_BUFFER = "pull answered=buffer"
    }
}
