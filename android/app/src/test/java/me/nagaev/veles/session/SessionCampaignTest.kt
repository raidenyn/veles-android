package me.nagaev.veles.session

import kotlinx.coroutines.test.runTest
import me.nagaev.veles.common.SeededInput
import me.nagaev.veles.common.campaign
import me.nagaev.veles.common.campaignTimeout
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionCampaignTest {
    private val key = ByteArray(32) { 1 }
    private val prefix = ByteArray(4) { 2 }
    private val session = ByteArray(8) { 3 }

    /** A value or the documented reject; anything else fails the campaign. */
    private inline fun decodes(decode: () -> Unit): Boolean = try {
        decode()
        true
    } catch (_: SessionReject) {
        false
    }

    private fun hostile(input: SeededInput, valid: ByteArray): ByteArray = if (input.int(4) == 0) input.bytes(512) else input.mutate(valid)

    @Test fun preAuthDecodersGiveAValueOrTheirReject() {
        val client = TestClient()
        val signature = SignatureFrame(Role.CLIENT, ByteArray(64) { 7 }).encode()
        campaign("preauth", SEED, 20_000) { input, _ ->
            decodes { PreAuthCodec.decode(hostile(input, client.helloFrame)) }
            decodes { ReconnectHello.decode(hostile(input, client.helloPayload), Role.CLIENT) }
            decodes { SignatureFrame.decode(hostile(input, signature), Role.CLIENT) }
        }
    }

    @Test fun aChangedRecordNeverOpens() {
        val direction = Direction.CLIENT_TO_PHONE
        val type = RecordType.APP_HEARTBEAT.wire
        val valid = RecordCodec.seal(key, prefix, session, direction, type, 5uL, ByteArray(0))
        campaign("record", SEED, 20_000) { input, _ ->
            val record = hostile(input, valid)
            val opened = decodes { RecordCodec.open(key, prefix, session, direction, 5uL, record) }
            assertFalse(opened && !record.contentEquals(valid))
        }
    }

    /** The client's messages of one exchange, each made when the phone's answers to the earlier ones are in. */
    private class Exchange {
        val client = TestClient()
        private val phone = TestIdentity.generate()
        val engine = TestPeers.engine(phone.signer, TestPeers.lookup(TestPeers.record(client)), FakeClock())

        suspend fun message(step: Int): ByteArray = when (step) {
            0 -> client.helloFrame
            1 -> client.signatureFrame()
            2 -> client.confirmRecord()
            else -> client.record(RecordType.APP_HEARTBEAT.wire, 1uL)
        }

        /** Takes the phone's answers; false when they are not the ones of a continuing exchange. */
        suspend fun deliver(step: Int, message: ByteArray): Boolean {
            val effects = engine.onInbound(message)
            val sends = effects.filterIsInstance<SessionEffect.Send>()
            if (effects.any { it == SessionEffect.Close }) return false
            if (step == 0) accept(sends)
            if (step == 1) engine.onSendComplete(checkNotNull(sends.single().completionToken), true)
            return true
        }

        fun accept(sends: List<SessionEffect.Send>) {
            val (hello, signature) = sends.map { PreAuthCodec.decode(it.bytes).second }
            client.acceptPhoneHello(hello, SignatureFrame.decode(signature, Role.PHONE).signature)
        }
    }

    /** Sends a message and says what the engine did with it; a session never opens after a change. */
    private suspend fun hostileStep(exchange: Exchange, step: Int, message: ByteArray): Boolean {
        val effects = exchange.engine.onInbound(message)
        assertTrue("opened after a change", effects.none { it is SessionEffect.Authenticated })
        assertTrue("delivered after a change", effects.none { it is SessionEffect.Deliver })
        val sends = effects.filterIsInstance<SessionEffect.Send>()
        sends.mapNotNull { it.completionToken }.forEach { exchange.engine.onSendComplete(it, true) }
        // The client goes on with its own first message, as it would not know of the change.
        if (step == 0 && sends.size == 2) runCatching { exchange.accept(sends) }
        if (effects.none { it == SessionEffect.Close }) return false
        assertTrue("input after the end", exchange.engine.onInbound(exchange.client.helloFrame).isEmpty())
        assertTrue("step $step left the session open", !exchange.engine.isOpen)
        return true
    }

    /**
     * Runs an exchange with one change at [changed] and sends the rest of it. The phone cannot see a
     * changed nonce in the first message, so only a later step has to refuse.
     */
    private suspend fun exchange(input: SeededInput, changed: Int, repeatPrevious: Boolean) {
        val exchange = Exchange()
        var previous = ByteArray(0)
        for (step in 0 until changed) {
            previous = exchange.message(step)
            assertTrue("valid step $step", exchange.deliver(step, previous))
        }
        val valid = exchange.message(changed)
        val hostile = if (repeatPrevious && changed > 0) previous else input.mutate(valid)
        if (hostileStep(exchange, changed, hostile)) return
        assertTrue("the changed last message was not refused", changed < OPENING_STEPS)
        sendRest(exchange, changed + 1)
        assertFalse(exchange.engine.isOpen)
    }

    /** The messages that the client can still make after a change; its own checks may stop it. */
    private suspend fun sendRest(exchange: Exchange, from: Int) {
        for (step in from until OPENING_STEPS) {
            val next = runCatching { exchange.message(step) }.getOrNull() ?: return
            if (hostileStep(exchange, step, next)) return
        }
    }

    @Test fun aChangedOrRepeatedMessageEndsTheSession() = runTest(timeout = campaignTimeout) {
        campaign("engine", SEED, 2_000) { input, run ->
            exchange(input, run % STEPS, input.int(4) == 0)
        }
    }

    private companion object {
        const val SEED = 0x53455353L
        const val STEPS = 4
        const val OPENING_STEPS = 3
    }
}
