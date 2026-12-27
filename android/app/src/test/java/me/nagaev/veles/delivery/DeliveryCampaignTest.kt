package me.nagaev.veles.delivery

import kotlinx.coroutines.test.runTest
import me.nagaev.veles.common.SeededInput
import me.nagaev.veles.common.campaign
import me.nagaev.veles.common.campaignTimeout
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.SessionClass
import me.nagaev.veles.session.SessionContext
import me.nagaev.veles.session.SessionReject
import org.junit.Assert.assertArrayEquals
import org.junit.Test

private val INSTALLATION = ByteArray(16) { (it + 1).toByte() }

/** The phone decodes two delivery bodies, `pull_request` and `event_ack`; it only encodes the others. */
class DeliveryCampaignTest {
    private var acknowledged = 0
    private var last = ByteArray(0)
    private val handler = OtpPullHandler(
        installationId = { INSTALLATION },
        recent = { DeliveryDecision.Eligible(DeliveryPolicy.ALWAYS, PhoneState(false, false), emptyList()) },
        observer = object : PullObserver {
            override fun acknowledged(sessionId: String, eventId: String) {
                acknowledged++
                assertArrayEquals(INSTALLATION, last.copyOf(INSTALLATION.size))
            }

            override fun blocked(sessionId: String) = Unit
        },
        log = {},
    ).forSession(SessionContext(ByteArray(8), SessionClass.FULL, "peer", null, 1, null))

    private fun body(input: SeededInput): ByteArray {
        val ack = INSTALLATION + ByteArray(16) { 0x5a }
        return if (input.int(2) == 0) input.bytes(64) else input.mutate(ack)
    }

    @Test fun hostileBodiesAreServedOrRefused() = runTest(timeout = campaignTimeout) {
        val types = listOf(RecordType.PULL_REQUEST.wire, RecordType.EVENT_ACK.wire, RecordType.PUSH_EVENT.wire)
        campaign("delivery", SEED, 20_000) { input, _ ->
            last = body(input)
            try {
                handler.handle(types[input.int(types.size)], last) { _, _ -> }
            } catch (_: SessionReject) {
                // The documented refusal.
            }
        }
    }

    private companion object {
        const val SEED = 0x44454C56L
    }
}
