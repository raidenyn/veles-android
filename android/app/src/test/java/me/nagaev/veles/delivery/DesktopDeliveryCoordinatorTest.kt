@file:OptIn(ExperimentalCoroutinesApi::class)

package me.nagaev.veles.delivery

import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.job
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.common.LogConfig
import me.nagaev.veles.common.LogSink
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.settings.SettingsRepository
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.concurrent.thread

private val UNLOCKED = PhoneState(interactive = true, unlocked = true)
private val LOCKED = PhoneState(interactive = true, unlocked = false)

class DesktopDeliveryCoordinatorTest {
    private class Harness(private val scope: TestScope) {
        var policy = DeliveryPolicy.UNLOCKED_ONLY
        var state = UNLOCKED
        var sleepOffset = 0L
        var onPolicyRead: () -> Unit = {}
        val lines = mutableListOf<String>()

        private val settings = mockk<SettingsRepository> {
            coEvery { currentDeliveryPolicy() } answers {
                onPolicyRead()
                policy
            }
        }
        private val clock = object : DeliveryClock {
            override fun elapsedMillis(): Long = scope.testScheduler.currentTime + sleepOffset
            override fun epochSeconds(): Long = 1_000
        }
        private val log = VelesLog(
            object : LogSink {
                override fun d(tag: String, msg: String) {
                    lines += "$tag $msg"
                }
            },
            object : LogConfig {
                override val rawContentEnabled = false
            },
            true,
        )
        val coordinator = DesktopDeliveryCoordinator(settings, { state }, clock, scope.backgroundScope, log)

        fun offer(code: String = "123456") = coordinator.onOtpMessageReceived(otpMessage(code = code))

        fun activeJobs() = scope.backgroundScope.coroutineContext.job.children.count { it.isActive }

        fun purgedLines() = lines.count { "purged retained=0" in it }

        fun runCurrent() = scope.runCurrent()

        fun advance(millis: Long) {
            scope.advanceTimeBy(millis)
            scope.runCurrent()
        }

        suspend fun eligible() = (coordinator.recentEvents() as DeliveryDecision.Eligible).events
    }

    private fun harness(enabled: Boolean = true, test: suspend Harness.() -> Unit) = runTest {
        val harness = Harness(this)
        if (enabled) harness.coordinator.onSharingEnabledChanged(true)
        harness.test()
    }

    @Test fun `a listener gets the id of an added event`() = harness {
        val ids = mutableListOf<String>()
        coordinator.addListener { ids += it }
        offer("111111")

        val event = (coordinator.event(ids.single()) as DeliveryDecision.Eligible).events.single()

        assertEquals("111111", event.event.content.code)
    }

    @Test fun `no listener call for a duplicate, a rejected message or while disabled`() = harness {
        val ids = mutableListOf<String>()
        offer("111111")
        coordinator.addListener { ids += it }
        offer("111111")
        offer("")
        coordinator.onSharingEnabledChanged(false)
        offer("222222")

        assertTrue(ids.isEmpty())
    }

    @Test fun `a removed listener is not called`() = harness {
        val ids = mutableListOf<String>()
        val listener: (String) -> Unit = { ids += it }
        coordinator.addListener(listener)
        coordinator.removeListener(listener)
        offer()

        assertTrue(ids.isEmpty())
    }

    @Test fun `a listener is called without the lock and may throw`() = harness {
        var counted = 0
        coordinator.addListener { error("boom") }
        coordinator.addListener {
            thread { counted = coordinator.bufferedCount() }.join()
        }

        offer()

        assertEquals(1, counted)
    }

    @Test fun `times of a blocked event are its arrival and ten minutes later`() = harness {
        state = LOCKED
        advance(5_000)
        offer()

        val time = coordinator.bufferedTimes().single()

        assertTrue(time.idPrefix, Regex("[0-9a-f]{8}").matches(time.idPrefix))
        assertEquals(5_000L, time.receivedAtMillis)
        assertEquals(605_000L, time.expiresAtMillis)
    }

    @Test fun `an expired event has no times`() = harness {
        offer()
        sleepOffset = 600_000

        assertEquals(emptyList<BufferedEventTime>(), coordinator.bufferedTimes())
    }

    @Test fun `observe answers without events`() = harness {
        offer()

        assertEquals(DeliveryDecision.Eligible(policy, state, emptyList()), coordinator.observe())
    }

    @Test fun `disabled drops offers and answers disabled`() = harness(enabled = false) {
        offer()
        state = LOCKED
        assertEquals(DeliveryDecision.Disabled, coordinator.recentEvents())
        coordinator.onSharingEnabledChanged(true)
        assertEquals(0, coordinator.bufferedCount())
    }

    @Test fun `eligible answer holds live events oldest first`() = harness {
        offer("111111")
        offer("222222")
        val events = eligible()
        assertEquals(listOf("111111", "222222"), events.map { it.event.content.code })
        assertEquals(events.map { it.event.id }, eligible().map { it.event.id })
        events.forEach { assertTrue(it.event.id, Regex("[0-9a-f]{32}").matches(it.event.id)) }
        assertNotEquals(events[0].event.id, events[1].event.id)
    }

    @Test fun `blocked then unlocked`() = harness {
        state = LOCKED
        offer()
        assertEquals(DeliveryDecision.Blocked(DeliveryPolicy.UNLOCKED_ONLY, LOCKED), coordinator.recentEvents())
        advance(60_000)
        state = UNLOCKED
        assertEquals(540, eligible().single().remainingLifetimeSeconds)
    }

    @Test fun `locked after receipt is blocked`() = harness {
        offer()
        state = LOCKED
        assertTrue(coordinator.recentEvents() is DeliveryDecision.Blocked)
    }

    @Test fun `policy change applies to the next request`() = harness {
        state = LOCKED
        offer()
        policy = DeliveryPolicy.ALWAYS
        assertEquals(1, eligible().size)
    }

    @Test fun `phone state is read after the policy`() = harness {
        offer()
        onPolicyRead = { state = LOCKED }
        assertTrue(coordinator.recentEvents() is DeliveryDecision.Blocked)
    }

    @Test fun `eligible and empty is not blocked`() = harness {
        assertEquals(DeliveryDecision.Eligible(DeliveryPolicy.UNLOCKED_ONLY, UNLOCKED, emptyList()), coordinator.recentEvents())
    }

    @Test fun `single reference`() = harness {
        offer()
        val id = eligible().single().event.id

        suspend fun referenced(value: String) = (coordinator.event(value) as DeliveryDecision.Eligible).events

        assertEquals(id, referenced(id).single().event.id)
        assertEquals(emptyList<LiveOtpEvent>(), referenced("00".repeat(16)))
        (1..5).forEach { offer("20000$it") }
        assertEquals("an evicted reference", emptyList<LiveOtpEvent>(), referenced(id))
        val last = eligible().last().event.id
        sleepOffset = 600_000
        assertEquals("an expired reference", emptyList<LiveOtpEvent>(), referenced(last))
        state = LOCKED
        assertTrue(coordinator.event(last) is DeliveryDecision.Blocked)
    }

    @Test fun `disable clears before it returns`() = harness {
        offer()
        coordinator.onSharingEnabledChanged(false)
        coordinator.onSharingEnabledChanged(true)
        assertEquals(0, coordinator.bufferedCount())
    }

    @Test fun `repeated enable keeps events`() = harness {
        offer()
        coordinator.onSharingEnabledChanged(true)
        coordinator.onSharingEnabledChanged(true)
        assertEquals(1, coordinator.bufferedCount())
    }

    @Test fun `purges without a request`() = harness {
        offer()
        advance(599_001)
        assertEquals(1, purgedLines())
        assertEquals(0, activeJobs())
    }

    @Test fun `a request right after a long sleep returns nothing`() = harness {
        offer()
        sleepOffset = 3_600_000
        assertEquals(emptyList<LiveOtpEvent>(), eligible())
    }

    @Test fun `purges within 30 seconds after sleep`() = harness {
        offer()
        runCurrent()
        sleepOffset = 3_600_000
        advance(30_000)
        assertEquals(1, purgedLines())
    }

    @Test fun `an old loop does not disturb a new one`() = harness {
        offer()
        advance(1_000)
        coordinator.onSharingEnabledChanged(false)
        coordinator.onSharingEnabledChanged(true)
        offer("222222")
        advance(1_000)
        assertEquals(1, activeJobs())
        advance(597_000)
        assertEquals(1, coordinator.bufferedCount())
        advance(1_001)
        assertEquals(1, purgedLines())
        assertEquals(0, activeJobs())
    }

    @Test fun `a loop starts again after a request emptied the buffer`() = harness {
        offer()
        runCurrent()
        sleepOffset = 600_000
        assertEquals(emptyList<LiveOtpEvent>(), eligible())
        advance(30_000)
        assertEquals(0, activeJobs())

        offer("222222")
        runCurrent()
        assertEquals(1, activeJobs())
        advance(599_001)
        assertEquals(2, purgedLines())
        assertEquals(0, activeJobs())
    }

    @Test fun `logs hold no message content`() = harness {
        val message = otpMessage(code = "987654", reference = "QRST", merchant = "SecretShop")
        coordinator.onOtpMessageReceived(message)
        coordinator.onOtpMessageReceived(message)
        coordinator.onOtpMessageReceived(otpMessage(code = "987654", merchant = "SecretShop".repeat(7)))
        state = LOCKED
        coordinator.recentEvents()
        advance(599_001)

        assertTrue(lines.toString(), lines.isNotEmpty())
        lines.forEach { line ->
            listOf("987654", "SecretShop", "QRST", "100.50", "10050").forEach { assertFalse(line, it in line) }
        }
    }
}
