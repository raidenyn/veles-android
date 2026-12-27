package me.nagaev.veles.sharing

import me.nagaev.veles.common.SeededInput
import me.nagaev.veles.common.campaign
import org.junit.Assert.assertTrue
import org.junit.Test

class FragmentCampaignTest {
    private val transport = GattTransport { 0L }
    private val documented = setOf(
        "partial", "complete", "missing_partial", "invalid_frame_size", "invalid_transaction", "invalid_length",
        "allocation_limit", "invalid_order", "invalid_payload_size", "conflict", "unknown_peer", "missing_mtu",
    )

    private fun join(peer: String, mtu: Int) {
        transport.connect(peer)
        transport.setMtu(peer, mtu)
    }

    /** The fragments of one random record, as a sender with [mtu] makes them. */
    private fun fragments(input: SeededInput, mtu: Int): List<ByteArray> {
        val sender = GattTransport { 0L }
        sender.connect("s")
        sender.setMtu("s", mtu)
        sender.enqueue("s", ByteArray(1 + input.int(1_024)) { it.toByte() })
        return generateSequence { sender.nextFragment("s")?.also { sender.notificationComplete("s", true) } }.toList()
    }

    private fun receive(peer: String, frame: ByteArray) {
        val result = transport.receive(peer, frame)
        assertTrue(result.diagnostic, result.diagnostic in documented)
        assertTrue((result.record?.size ?: 0) <= GattTransport.MAX_RECORD_BYTES)
    }

    @Test fun hostileFragmentsGiveOnlyDocumentedResults() {
        campaign("fragments", SEED, 20_000) { input, run ->
            val peer = "${run % PEERS}"
            val mtu = if (run % 2 == 0) GattTransport.MIN_MTU else GattTransport.MAX_MTU
            join(peer, mtu)
            val valid = fragments(input, mtu)
            val changed = input.int(valid.size)
            valid.forEachIndexed { index, frame ->
                receive(peer, if (index == changed) input.mutate(frame) else frame)
            }
            receive(peer, input.bytes(GattTransport.ATTRIBUTE_VALUE_MAX + 1))
        }
    }

    private companion object {
        const val SEED = 0x46524147L
        const val PEERS = 8
    }
}
