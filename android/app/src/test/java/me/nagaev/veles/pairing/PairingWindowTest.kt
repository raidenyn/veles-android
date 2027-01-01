package me.nagaev.veles.pairing

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.SecureRandom
import kotlin.concurrent.thread

class PairingWindowTest : PairingTestBase() {
    private var now = 0L

    @Test
    fun snapshot_before_the_first_window() = assertEquals(WindowSnapshot(0, null, null), PairingWindow({ now }).snapshot())

    @Test
    fun snapshot_counts_down_and_reports_the_deadline() {
        now = 1_000L
        val window = PairingWindow({ now })
        window.open()
        assertEquals(WindowSnapshot(1, 300_000L, null), window.snapshot())
        now += 299_999L
        assertEquals(1L, window.snapshot().remainingMillis)
        now += 50_000L
        assertEquals(WindowSnapshot(1, null, WindowEnd(expired = true, atMillis = 301_000L)), window.snapshot())
    }

    @Test
    fun snapshot_after_cancel_and_reopen() {
        val window = PairingWindow({ now })
        window.open()
        now = 5_000L
        window.cancel()
        window.cancel()
        assertEquals(WindowSnapshot(1, null, WindowEnd(expired = false, atMillis = 5_000L)), window.snapshot())
        now = 6_000L
        window.cancel()
        assertEquals(5_000L, window.snapshot().end?.atMillis)
        window.open()
        assertEquals(WindowSnapshot(2, 300_000L, null), window.snapshot())
    }

    @Test
    fun window_expires_at_300s() {
        now = 1_000L
        val window = PairingWindow({ now }, ScriptedRandom(PAIRING_ID, draw(7)))
        val opened = window.open()

        now += 299_999L
        assertTrue(window.isOpen())

        now += 1L
        assertFalse("the window closes at exactly 300 000 ms", window.isOpen())
        assertArrayEquals("the code is erased on expiry", ByteArray(6), opened.code.copyBytes())
        assertThrows(IllegalStateException::class.java) { window.codeBytes() }
        assertTrue(window.pairingId.isEmpty())
    }

    @Test
    fun second_open_refused() {
        now = 0L
        val random = ScriptedRandom(PAIRING_ID, draw(42))
        val window = PairingWindow({ now }, random)
        val opened = window.open()
        val codeBefore = window.codeBytes()

        assertThrows(IllegalStateException::class.java) { window.open() }

        assertTrue("the open window is unchanged", window.isOpen())
        assertArrayEquals(PAIRING_ID, window.pairingId)
        assertArrayEquals(opened.pairingId, window.pairingId)
        assertArrayEquals(codeBefore, window.codeBytes())
        assertEquals("a refused open draws nothing", 2, random.calls)
    }

    @Test
    fun window_state_absent_after_restart() {
        now = 0L
        val window = PairingWindow({ now }, ScriptedRandom(PAIRING_ID, draw(42)))
        window.open()

        // Process death loses every in-memory object. Nothing is persisted, so the
        // restarted process starts closed with no id and no code.
        val restarted = PairingWindow({ now }, SecureRandom())
        assertFalse(restarted.isOpen())
        assertTrue(restarted.pairingId.isEmpty())
        assertThrows(IllegalStateException::class.java) { restarted.codeBytes() }
    }

    @Test
    fun code_is_six_digits_with_leading_zeros_uniform() {
        now = 0L
        val random = ScriptedRandom(
            PAIRING_ID,
            draw(0xFFFF_FFFFL),
            draw(42L),
        )
        val window = PairingWindow({ now }, random)

        val opened = window.open()

        assertArrayEquals(
            "drew ${String(opened.code.copyBytes(), Charsets.US_ASCII)}",
            "000042".toByteArray(Charsets.US_ASCII),
            opened.code.copyBytes(),
        )
        assertArrayEquals("000042".toByteArray(Charsets.US_ASCII), window.codeBytes())
        assertEquals("the out-of-range draw must be rejected, not wrapped", 3, random.calls)
    }

    @Test
    fun code_toString_redacts() {
        now = 0L
        val window = PairingWindow({ now }, ScriptedRandom(PAIRING_ID, draw(42)))
        val opened = window.open()

        val text = opened.code.toString()
        assertFalse("toString must not contain the code", text.contains("000042"))
        assertFalse("toString must not contain the digits", text.contains("42"))
        assertTrue(text.contains("REDACTED"))

        val refusal = assertThrows(IllegalStateException::class.java) { window.open() }
        assertFalse(refusal.message.orEmpty().contains("000042"))
        assertFalse(refusal.message.orEmpty().contains("42"))
    }

    @Test
    fun closeExpired_ends_its_own_generation_at_the_deadline() {
        val window = PairingWindow({ now })
        val opened = window.open()

        now = 299_999L
        assertFalse(window.closeExpired(1))
        assertTrue(window.isOpen())

        now = 300_000L
        assertTrue(window.closeExpired(1))
        assertArrayEquals(ByteArray(6), opened.code.copyBytes())
        assertTrue("an earlier access ended it", window.closeExpired(1))
    }

    @Test
    fun no_new_window_opens_while_an_expired_one_is_cleared() {
        val window = PairingWindow({ now })
        window.open()
        now = 300_000L
        var openedDuringClear = true

        window.closeExpired(1) {
            val opener = thread { window.open() }
            // Until the opener waits for the window or has ended: no time is involved.
            while (opener.state != Thread.State.BLOCKED && opener.isAlive) Thread.yield()
            openedDuringClear = !opener.isAlive
        }

        assertFalse(openedDuringClear)
    }

    @Test
    fun closeExpired_clears_nothing_for_a_replaced_window() {
        val window = PairingWindow({ now })
        window.open()
        now = 300_000L
        window.open()
        var cleared = false

        assertFalse(window.closeExpired(1) { cleared = true })
        assertFalse(cleared)
    }

    @Test
    fun closeExpired_leaves_another_generation_alone() {
        val window = PairingWindow({ now })
        window.open()
        window.cancel()
        assertFalse("cancelled, not expired", window.closeExpired(1))

        window.open()
        now = 300_000L

        assertFalse(window.closeExpired(1))
        assertTrue(window.closeExpired(2))
    }

    private fun draw(value: Long): ByteArray = byteArrayOf(
        (value ushr 24).toByte(),
        (value ushr 16).toByte(),
        (value ushr 8).toByte(),
        value.toByte(),
    )

    private class ScriptedRandom(private vararg val draws: ByteArray) : SecureRandom() {
        private var index = 0

        val calls: Int get() = index

        override fun nextBytes(bytes: ByteArray) {
            val draw = draws[index]
            assertEquals("scripted draw size", bytes.size, draw.size)
            draw.copyInto(bytes)
            index++
        }
    }

    private companion object {
        val PAIRING_ID = ByteArray(16) { (it + 1).toByte() }
    }
}
