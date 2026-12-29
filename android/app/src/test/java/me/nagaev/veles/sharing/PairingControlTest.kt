package me.nagaev.veles.sharing

import me.nagaev.veles.pairing.PairingWindow
import me.nagaev.veles.pairing.WindowSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingControlTest {
    private var now = 0L
    private val window = PairingWindow({ now })
    private val opened = mutableListOf<WindowSnapshot>()
    private val control = PairingControl(window, { now }, opened::add)

    /** What the machine calls at a verified cB. */
    private fun consume() = window.cancel()

    @Test
    fun idleBeforeStart() {
        assertEquals(PairingPhase.Idle, control.phase())
        assertNull(control.code())
    }

    @Test
    fun openShowsRemainingAndCode() {
        assertTrue(control.start())
        assertEquals(PairingPhase.Open(1, 300_000L), control.phase())
        assertEquals(String(window.codeBytes(), Charsets.US_ASCII), control.code())
    }

    @Test
    fun eachOpenedWindowIsReportedOnce() {
        control.start()
        control.start()
        control.cancel()
        control.start()

        assertEquals(listOf(1, 2), opened.map { it.generation })
    }

    @Test
    fun secondStartIsRefused() {
        control.start()
        val code = control.code()
        assertFalse(control.start())
        assertEquals(PairingPhase.Open(1, 300_000L), control.phase())
        assertEquals(code, control.code())
    }

    @Test
    fun expires() {
        control.start()
        now = 299_999L
        assertEquals(PairingPhase.Open(1, 1L), control.phase())
        now = 300_000L
        assertEquals(PairingPhase.Expired, control.phase())
        assertNull(control.code())
        control.dismiss()
        assertEquals(PairingPhase.Idle, control.phase())
    }

    @Test
    fun cancelReturnsToIdle() {
        control.start()
        control.cancel()
        assertEquals(PairingPhase.Idle, control.phase())
        assertFalse(window.isOpen())
    }

    @Test
    fun acceptedCodeFinishesThenPairs() {
        control.start()
        consume()
        assertEquals(PairingPhase.Finishing, control.phase())
        control.onFingerprint(FINGERPRINT)
        assertEquals(PairingPhase.Paired(FINGERPRINT), control.phase())
    }

    @Test
    fun acceptedInTheLastMillisecondIsNotExpired() {
        control.start()
        now = 299_999L
        consume()
        now = 300_500L
        assertEquals(PairingPhase.Finishing, control.phase())
    }

    @Test
    fun noResultFailsAfterThirtySeconds() {
        control.start()
        now = 10_000L
        consume()
        now = 39_999L
        assertEquals(PairingPhase.Finishing, control.phase())
        now = 40_000L
        assertEquals(PairingPhase.Failed, control.phase())
        control.onFingerprint(FINGERPRINT)
        assertEquals(PairingPhase.Paired(FINGERPRINT), control.phase())
    }

    @Test
    fun lateFirstReadUsesTheRealEnd() {
        control.start()
        now = 10_000L
        consume()
        now = 100_000L
        assertEquals(PairingPhase.Failed, control.phase())
    }

    @Test
    fun dismissDoesNotHideFinishing() {
        control.start()
        consume()
        control.dismiss()
        assertEquals(PairingPhase.Finishing, control.phase())
    }

    @Test
    fun lateFingerprintDoesNotEndANewWindow() {
        control.start()
        consume()
        now = 30_000L
        assertTrue(control.start())
        control.onFingerprint(FINGERPRINT)
        assertEquals(PairingPhase.Open(2, 300_000L), control.phase())
        now = 330_000L
        assertEquals(PairingPhase.Expired, control.phase())
    }

    @Test
    fun earlierFingerprintIsNotReused() {
        control.start()
        consume()
        control.onFingerprint(FINGERPRINT)
        control.start()
        consume()
        assertEquals(PairingPhase.Finishing, control.phase())
        now = 30_000L
        assertEquals(PairingPhase.Failed, control.phase())
    }

    @Test
    fun windowOpenedElsewhereIsShown() {
        window.open()
        assertEquals(PairingPhase.Open(1, 300_000L), control.phase())
    }

    private companion object {
        const val FINGERPRINT = "3D9F 07B2 C41A"
    }
}
