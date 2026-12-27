package me.nagaev.veles.pairing

import kotlinx.coroutines.test.runTest
import me.nagaev.veles.common.SeededInput
import me.nagaev.veles.common.campaign
import me.nagaev.veles.common.campaignTimeout
import me.nagaev.veles.crypto.VelesCrypto
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.Role
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SEED = 0x50414952L

internal class PairingCampaignTest : EnrollmentTestBase() {
    private val real = VelesPairingCore()
    override val machineCore: PairingCore get() = real

    private fun hostile(input: SeededInput, valid: ByteArray): ByteArray = if (input.int(4) == 0) input.bytes(512) else input.mutate(valid)

    @Test fun pairingDecodersGiveAValueOrTheirReject() {
        val frame = requestFrame(ByteArray(NONCE_BYTES))
        val body = Harness().clientIdentityBody()
        campaign("pairing-decoders", SEED, 20_000) { input, _ ->
            try {
                PairingFrames.decode(hostile(input, frame))
            } catch (_: PairingFrameReject) {
                // The documented refusal.
            }
            try {
                EnrollmentRecords.decode(hostile(input, body), IdentityRole.CLIENT)
            } catch (_: EnrollmentReject) {
                // The documented refusal.
            }
        }
    }

    /** The client's side of one pairing with the real core, one message a step. */
    private inner class Client {
        val harness = Harness().apply { window.open() }
        private lateinit var started: Started
        private lateinit var phonePoint: ByteArray
        private lateinit var ca: ByteArray
        private lateinit var cb: ByteArray

        fun message(step: Int): ByteArray = when (step) {
            0 -> harness.requestFrame()
            1 -> pointFrame(started.point)
            2 -> confirmFrame(cb)
            3 -> harness.clientRecord(RecordType.ENROLL_IDENTITY, 0uL, identity())
            4 -> harness.clientRecord(RecordType.ACTIVATION_COMMIT, 1uL, harness.clientProof(STAGE_COMMIT))
            else -> harness.clientRecord(RecordType.ACTIVATION_ACK, 2uL, harness.clientProof(STAGE_ACK))
        }

        private fun identity(): ByteArray = harness.clientIdentityBody().also { harness.useClientBody(it) }

        /** Takes the phone's answer; false when the exchange cannot go on. */
        suspend fun deliver(step: Int, message: ByteArray): Boolean {
            val out = harness.machine.onFrame(message)
            return runCatching { accept(step, out) }.isSuccess
        }

        private fun accept(step: Int, out: List<Outgoing>) {
            when (step) {
                0 -> join(offerOf(out))
                1 -> answer(payload(out, CA_TYPE))
                2 -> adopt(singleRecord(out))
            }
        }

        private fun join(offer: Companion.Offer) {
            phonePoint = offer.point
            harness.useOffer(offer)
            started = real.start(Role.CLIENT, harness.window.codeBytes(), harness.context)
        }

        private fun answer(phoneConfirmation: ByteArray) {
            ca = phoneConfirmation
            real.exchange(started.handle, phonePoint)
            cb = real.confirm(started.handle, ca)
        }

        private fun adopt(record: ByteArray) {
            val ke = real.finish(started.handle)
            harness.adoptExchange(started.point, ca, cb, ke, record)
        }

        private fun payload(out: List<Outgoing>, type: Int): ByteArray {
            check(frameType(out) == type)
            return singleRecord(out).let { it.copyOfRange(HEADER, it.size) }
        }

        suspend fun end() {
            harness.machine.onDisconnect()
            if (this::started.isInitialized) runCatching { real.close(started.handle) }
        }
    }

    private suspend fun step(client: Client, step: Int): ByteArray = client.message(step).also {
        assertTrue("valid step $step", client.deliver(step, it))
    }

    @Test fun theUnchangedExchangeActivates() = runTest {
        val client = Client()
        repeat(STEPS) { step(client, it) }
        assertEquals(PairingState.ACTIVE, client.harness.machine.state)
        client.end()
    }

    /** Changes one message, or repeats the one before it in its place, and sends the rest. */
    private suspend fun changedExchange(input: SeededInput, changed: Int, repeatPrevious: Boolean) {
        val client = Client()
        var previous = ByteArray(0)
        for (index in 0 until changed) previous = step(client, index)
        var open = true
        for (index in changed until STEPS) {
            val valid = if (open) runCatching { client.message(index) }.getOrNull() else null
            val hostile = valid?.let { replaced(input, it, previous.takeIf { repeatPrevious && index == changed }, index == changed) }
            open = hostile != null && client.deliver(index, hostile)
        }
        assertNotEquals("activated after a change of step $changed", PairingState.ACTIVE, client.harness.machine.state)
        assertTrue("active peer after a change of step $changed", client.harness.trust.activePeers().isEmpty())
        client.end()
        assertEquals("open core handles", 0, real.openHandles())
    }

    private fun replaced(input: SeededInput, valid: ByteArray, previous: ByteArray?, change: Boolean): ByteArray = when {
        !change -> valid
        previous != null && previous.isNotEmpty() -> previous
        else -> input.mutate(valid)
    }

    @Test fun aChangedOrRepeatedMessageNeverActivates() = runTest(timeout = campaignTimeout) {
        campaign("pairing", SEED, 2_000) { input, run ->
            changedExchange(input, run % STEPS, input.int(4) == 0)
        }
    }

    private fun command(input: SeededInput, valid: ByteArray): ByteArray = if (input.int(4) == 0) input.bytes(256) else input.mutate(valid)

    @Test fun theNativeEntryTakesHostileCommands() {
        val context = Harness().apply { offer() }.context
        val start = byteArrayOf(1, 1, 2) + "123456".toByteArray() + context
        campaign("jni", SEED, 300) { input, _ ->
            val live = VelesCrypto.pairingCommand(start)
            val handle = live.copyOfRange(1, 9)
            val point = live.copyOfRange(9, live.size)
            val commands = listOf(start, byteArrayOf(1, 2) + handle + point, byteArrayOf(1, 3) + handle + ByteArray(32))
            val answer = VelesCrypto.pairingCommand(command(input, commands[input.int(commands.size)]))
            assertTrue(answer.isNotEmpty() && answer[0] in DOCUMENTED)
            // A changed start may have opened another execution: every one of them is closed.
            if (answer.size > HANDLE_END) VelesCrypto.pairingCommand(byteArrayOf(1, 5) + answer.copyOfRange(1, HANDLE_END))
            VelesCrypto.pairingCommand(byteArrayOf(1, 5) + handle)
        }
    }

    private companion object {
        const val STEPS = 6
        const val HANDLE_END = 9
        val DOCUMENTED = byteArrayOf(0, 1, 2, 4)
    }
}
