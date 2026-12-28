package me.nagaev.veles.debugprobe

import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.common.LogConfig
import me.nagaev.veles.common.LogSink
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.delivery.DeliveryClock
import me.nagaev.veles.delivery.DeliveryDecision
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.delivery.DesktopDeliveryCoordinator
import me.nagaev.veles.delivery.LIFETIME_MILLIS
import me.nagaev.veles.delivery.PhoneState
import me.nagaev.veles.delivery.ShortLifetime
import me.nagaev.veles.otp.handlers.Money
import me.nagaev.veles.otp.handlers.Otp
import me.nagaev.veles.otp.handlers.OtpMessage
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.trust.IdentityKeyStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigDecimal

private val LOCKED = PhoneState(interactive = true, unlocked = false)

class DeliveryCommandsTest {
    private class Harness(scope: TestScope) {
        var policy = DeliveryPolicy.ALWAYS
        var elapsed = 0L
        val results = mutableListOf<String>()
        private val settings = mockk<SettingsRepository> {
            coEvery { currentDeliveryPolicy() } answers { policy }
            coEvery { setDeliveryPolicy(any()) } answers { policy = firstArg() }
        }
        private val log = VelesLog(
            object : LogSink {
                override fun d(tag: String, msg: String) = Unit
            },
            object : LogConfig {
                override val rawContentEnabled = false
            },
            true,
        )
        val coordinator = DesktopDeliveryCoordinator(
            settings,
            { LOCKED },
            object : DeliveryClock {
                override fun elapsedMillis(): Long = elapsed
                override fun epochSeconds(): Long = 1_000
            },
            scope.backgroundScope,
            log,
        )
        val commands = DeliveryCommands(coordinator, settings, { 1_700_000_000_000 }, { elapsed }) { results += it }

        suspend fun times(): String {
            commands.times()
            return results.last()
        }

        fun offer(code: String) = coordinator.onOtpMessageReceived(
            OtpMessage(Otp(value = code, id = "QRST"), Money(BigDecimal("100.50"), "THB"), "SecretShop"),
        )

        suspend fun status(): String {
            commands.status()
            return results.last()
        }

        suspend fun setPolicy(name: String?): String {
            commands.setPolicy(name)
            return results.last()
        }
    }

    private fun harness(enabled: Boolean = true, test: suspend Harness.() -> Unit) = runTest {
        val harness = Harness(this)
        if (enabled) harness.coordinator.onSharingEnabledChanged(true)
        harness.test()
    }

    @After fun restoreLifetime() {
        ShortLifetime.set((LIFETIME_MILLIS / 1_000).toInt())
    }

    @Test fun `eligible lists short ids and lifetimes oldest first`() = harness {
        offer("111111")
        elapsed = 60_000
        offer("222222")

        val line = status()

        val ids = (coordinator.recentEvents() as DeliveryDecision.Eligible).events.map { it.event.id.take(8) }
        assertEquals(
            "delivery eligible policy=always interactive=true unlocked=false buffered=2 events=${ids[0]}:540,${ids[1]}:600",
            line,
        )
    }

    @Test fun `eligible and empty`() = harness {
        assertEquals("delivery eligible policy=always interactive=true unlocked=false buffered=0 events=", status())
    }

    @Test fun blocked() = harness {
        policy = DeliveryPolicy.UNLOCKED_ONLY
        offer("111111")

        assertEquals("delivery blocked policy=unlocked_only interactive=true unlocked=false buffered=1", status())
    }

    @Test fun disabled() = harness(enabled = false) {
        offer("111111")

        assertEquals("delivery disabled buffered=0", status())
    }

    @Test fun `sets a policy by name`() = harness {
        assertEquals("delivery policy=display_on", setPolicy("display_on"))
        assertEquals(DeliveryPolicy.DISPLAY_ON, policy)
    }

    @Test fun `refuses a missing or unknown policy`() = harness {
        assertEquals("delivery policy refused", setPolicy(null))
        assertEquals("delivery policy refused", setPolicy("ALWAYS "))
        assertEquals(DeliveryPolicy.ALWAYS, policy)
    }

    @Test fun `times of a blocked event`() = harness {
        policy = DeliveryPolicy.UNLOCKED_ONLY
        elapsed = 5_000
        offer("111111")
        elapsed = 65_000

        val line = times()

        val id = coordinator.bufferedTimes().single().idPrefix
        assertEquals(
            "times wall=1700000000000 elapsed=65000 policy=unlocked_only interactive=true unlocked=false " +
                "events=$id:5000:605000",
            line,
        )
    }

    @Test fun `times without an event, and while disabled`() = harness {
        assertEquals("times wall=1700000000000 elapsed=0 policy=always interactive=true unlocked=false events=", times())
        coordinator.onSharingEnabledChanged(false)
        assertEquals("times disabled", times())
    }

    @Test fun `dropping the identity key answers what it found`() {
        val keys = mockk<IdentityKeyStore>(relaxUnitFun = true) { every { publicKey() } returnsMany listOf("key", null) }

        assertEquals("identity key dropped", dropIdentityKey(keys))
        assertEquals("identity key missing", dropIdentityKey(keys))

        verify(exactly = 1) { keys.delete() }
    }

    @Test fun `a short lifetime holds for new events only`() = harness {
        offer("111111")
        commands.setLifetime("30")
        offer("222222")

        assertEquals("VelesLifetime seconds=30", results.last())
        assertEquals(listOf(600_000L, 30_000L), coordinator.bufferedTimes().map { it.expiresAtMillis - it.receivedAtMillis })
    }

    @Test fun `other lifetimes are refused and change nothing`() = harness {
        for (value in listOf(null, "", "4", "601", "-30", "30.5", "x")) {
            commands.setLifetime(value)
            assertEquals("VelesLifetime refused", results.last())
            assertEquals(LIFETIME_MILLIS, ShortLifetime.millis())
        }
    }

    @Test fun `no result holds message content`() = harness {
        offer("987654")
        times()
        status()
        policy = DeliveryPolicy.UNLOCKED_ONLY
        status()

        assertTrue(results.isNotEmpty())
        results.forEach { line ->
            listOf("987654", "SecretShop", "QRST", "100.50").forEach { assertFalse(line, it in line) }
        }
    }
}
