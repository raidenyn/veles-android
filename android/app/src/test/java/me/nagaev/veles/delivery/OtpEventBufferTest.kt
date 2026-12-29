package me.nagaev.veles.delivery

import android.app.Notification
import me.nagaev.veles.otp.handlers.Money
import me.nagaev.veles.otp.handlers.Otp
import me.nagaev.veles.otp.handlers.OtpMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.math.BigDecimal

/** A hand-advanced clock; [reads] can script the next values of one operation. */
internal class FakeClock : DeliveryClock {
    var elapsed = 0L
    var epoch = 1_000L
    val reads = ArrayDeque<Long>()
    override fun elapsedMillis(): Long = reads.removeFirstOrNull() ?: elapsed
    override fun epochSeconds(): Long = epoch
}

internal fun otpMessage(
    code: String = "123456",
    reference: String = "ABCD",
    merchant: String = "Shop",
) = OtpMessage(Otp(value = code, id = reference), Money(BigDecimal("100.50"), "THB"), merchant)

class OtpEventBufferTest {
    private val clock = FakeClock()
    private var ids = 0
    private val buffer = OtpEventBuffer(clock) { "id${++ids}" }

    private fun codes() = buffer.live().map { it.event.content.code }

    private fun offer(n: Int) = buffer.offer(otpMessage(code = "code$n"))

    @Test fun `sixth event evicts the oldest`() {
        (1..6).forEach { offer(it) }
        assertEquals((2..6).map { "code$it" }, codes())
        assertNull(buffer.live("id1"))
    }

    @Test fun `lifetime is floored and bounded`() {
        offer(1)
        assertEquals(600, buffer.live().single().remainingLifetimeSeconds)
        clock.elapsed = 1
        assertEquals(599, buffer.live().single().remainingLifetimeSeconds)
        clock.elapsed = 599_000
        assertEquals(1, buffer.live().single().remainingLifetimeSeconds)
        clock.elapsed = 599_001
        assertEquals(emptyList<LiveOtpEvent>(), buffer.live())
    }

    @Test fun `duplicate keeps id receipt time and expiry`() {
        offer(1)
        clock.elapsed = 120_000
        clock.epoch = 1_120
        assertEquals(OfferResult.DUPLICATE, offer(1))
        val live = buffer.live().single()
        assertEquals("id1", live.event.id)
        assertEquals(1_000L, live.event.receiptEpochSeconds)
        assertEquals(480, live.remainingLifetimeSeconds)
    }

    @Test fun `the same code with another visibility is a duplicate`() {
        offer(1)
        val hidden = otpMessage(code = "code1").copy(visibility = Notification.VISIBILITY_SECRET)

        assertEquals(OfferResult.DUPLICATE, buffer.offer(hidden))
    }

    @Test fun `duplicate does not evict`() {
        (1..5).forEach { offer(it) }
        offer(1)
        assertEquals((1..5).map { "code$it" }, codes())
    }

    @Test fun `different reference is a different event`() {
        buffer.offer(otpMessage(reference = "ABCD"))
        assertEquals(OfferResult.ADDED, buffer.offer(otpMessage(reference = "WXYZ")))
        assertEquals(2, buffer.live().size)
    }

    @Test fun `same message after expiry is a new event`() {
        offer(1)
        clock.elapsed = 600_000
        assertEquals(OfferResult.ADDED, offer(1))
        val live = buffer.live().single()
        assertEquals("id2", live.event.id)
        assertEquals(600, live.remainingLifetimeSeconds)
    }

    @Test fun `rejected message changes nothing`() {
        (1..5).forEach { offer(it) }
        assertEquals(OfferResult.REJECTED, buffer.offer(otpMessage(merchant = "m".repeat(65))))
        assertEquals((1..5).map { "code$it" }, codes())
    }

    @Test fun `expired events are purged before eviction`() {
        offer(1)
        clock.elapsed = 500_000
        (2..5).forEach { offer(it) }
        clock.elapsed = 600_000
        offer(6)
        assertEquals((2..6).map { "code$it" }, codes())
    }

    @Test fun `wall clock change has no effect`() {
        offer(1)
        clock.epoch += 100_000
        assertEquals(600, buffer.live().single().remainingLifetimeSeconds)
    }

    @Test fun `one clock reading per operation`() {
        offer(1)
        clock.reads += listOf(599_000L, 599_001L)
        assertEquals(listOf(1), buffer.live().map { it.remainingLifetimeSeconds })
    }

    @Test fun `next expiry and clear`() {
        assertNull(buffer.millisToNextExpiry())
        offer(1)
        assertEquals(599_001L, buffer.millisToNextExpiry())
        buffer.clear()
        assertNull(buffer.millisToNextExpiry())
        offer(2)
        clock.elapsed = 599_001
        assertEquals(0, buffer.purge())
    }

    @Test fun `a later short lifetime ends first and moves no earlier expiry`() {
        var lifetime = LIFETIME_MILLIS
        val buffer = OtpEventBuffer(clock, { lifetime }) { "id${++ids}" }
        buffer.offer(otpMessage(code = "code1"))
        lifetime = 30_000
        buffer.offer(otpMessage(code = "code2"))
        assertEquals(listOf(600, 30), buffer.live().map { it.remainingLifetimeSeconds })
        assertEquals(29_001L, buffer.millisToNextExpiry())
        clock.elapsed = 29_001
        assertEquals(listOf("code1"), buffer.live().map { it.event.content.code })
        assertEquals(listOf(600_000L), buffer.times().map { it.expiresAtMillis })
    }

    @Test fun `no lifetime is longer than ten minutes`() {
        val buffer = OtpEventBuffer(clock, { 601_000 }) { "id${++ids}" }
        buffer.offer(otpMessage(code = "code1"))
        assertEquals(600, buffer.live().single().remainingLifetimeSeconds)
    }
}
