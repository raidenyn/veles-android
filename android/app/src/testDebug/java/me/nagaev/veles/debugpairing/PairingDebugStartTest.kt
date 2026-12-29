package me.nagaev.veles.debugpairing

import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.pairing.PairingAdmission
import me.nagaev.veles.pairing.ProofRegistry
import me.nagaev.veles.session.BuildSessionExtensions
import me.nagaev.veles.sharing.PairingEndpoint
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The debug screen and broadcast open the window the way the app does, deadline included. */
@OptIn(ExperimentalCoroutinesApi::class)
class PairingDebugStartTest {
    @After
    fun detach() = PairingDebugHooks.detach()

    @Test
    fun a_window_opened_by_the_debug_surface_closes_at_its_deadline() = runTest {
        val endpoint = PairingEndpoint(
            clock = { testScheduler.currentTime },
            trust = mockk(),
            proofs = ProofRegistry(),
            admission = PairingAdmission(clock = { testScheduler.currentTime }),
            scope = CoroutineScope(StandardTestDispatcher(testScheduler)),
        )
        BuildSessionExtensions.attachPairing(endpoint) {}

        assertTrue(PairingDebugHooks.start())
        assertFalse("a second start is refused", PairingDebugHooks.start())
        advanceUntilIdle()

        assertEquals("the deadline was waited for", 300_000L, testScheduler.currentTime)
    }
}
