package me.nagaev.veles.session

import me.nagaev.veles.debugprobe.DebugProbeRuntime
import me.nagaev.veles.debugprobe.ElapsedClock
import me.nagaev.veles.debugprobe.GateBFixture
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PushGateTest {
    @After
    fun clear() {
        DebugProbeRuntime.fixture = null
    }

    @Test
    fun `an armed fixture holds real pushes back`() {
        DebugProbeRuntime.fixture = null
        assertTrue(BuildSessionExtensions.pushAllowed())
        val fixture = GateBFixture(
            localInstallationId = ByteArray(16),
            elapsed = ElapsedClock { 0L },
            wallMillis = { 0L },
            random = { ByteArray(it) { index -> index.toByte() } },
            log = {},
        )
        DebugProbeRuntime.fixture = fixture
        assertTrue(BuildSessionExtensions.pushAllowed())

        fixture.seed(List(5) { 60 })
        assertFalse(BuildSessionExtensions.pushAllowed())

        fixture.disarm()
        assertTrue(BuildSessionExtensions.pushAllowed())
    }
}
