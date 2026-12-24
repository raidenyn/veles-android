@file:OptIn(ExperimentalCoroutinesApi::class)

package me.nagaev.veles.delivery

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.session.RecordSender
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private val LOG_FORMS = Regex(
    "push (sent|repeated|acked|dropped=(unacknowledged|blocked|gone|held|unsent)|skipped=(blocked|full|busy|held)|failed=\\w+)",
)

class PushFanOutTest {
    private val source = FakeSource()
    private val log = mutableListOf<String>()
    private var installation = PUSH_INSTALLATION

    private fun TestScope.fanOut(): PushFanOut {
        val clock = { testScheduler.currentTime }
        return PushFanOut(source, { installation }, { true }, clock, backgroundScope, { log += it })
    }

    private fun TestScope.open(fanOut: PushFanOut, id: String, sender: RecordSender) {
        fanOut.opened(id, sender)
        runCurrent()
    }

    private fun TestScope.offer(fanOut: PushFanOut, id: String) {
        fanOut.offer(id)
        runCurrent()
    }

    private fun finish() = assertTrue(log.toString(), log.all { LOG_FORMS.matches(it) })

    @Test
    fun `every open session gets the event`() = runTest {
        val fanOut = fanOut()
        val a = FakeSender()
        val b = FakeSender()
        open(fanOut, "a", a)
        open(fanOut, "b", b)

        offer(fanOut, PUSH_A)

        assertEquals(listOf(PUSH_A), a.pushedIds())
        assertEquals(listOf(PUSH_A), b.pushedIds())
        finish()
    }

    @Test
    fun `blocked when offered`() = runTest {
        val fanOut = fanOut()
        val a = FakeSender()
        open(fanOut, "a", a)
        source.blocked = true
        offer(fanOut, PUSH_A)
        source.blocked = false
        runCurrent()

        assertTrue(a.pushed().isEmpty())
        assertEquals(listOf("push skipped=blocked"), log)
    }

    @Test
    fun `session opened after the offer gets nothing`() = runTest {
        val fanOut = fanOut()
        offer(fanOut, PUSH_A)
        val a = FakeSender()
        open(fanOut, "a", a)

        assertTrue(a.pushed().isEmpty())
    }

    @Test
    fun `one silent session`() = runTest {
        val fanOut = fanOut()
        val a = FakeSender()
        lateinit var b: FakeSender
        b = FakeSender { if (b.pushedIds().isNotEmpty()) fanOut.acknowledged("b", b.pushedIds().last()) }
        open(fanOut, "a", a)
        open(fanOut, "b", b)

        listOf(PUSH_A, PUSH_B, PUSH_C).forEach { offer(fanOut, it) }

        assertEquals(listOf(PUSH_A, PUSH_B, PUSH_C), b.pushedIds())
        assertEquals(listOf(PUSH_A), a.pushedIds())
        assertEquals(0L, testScheduler.currentTime)
        finish()
    }

    @Test
    fun `a sender that never returns`() = runTest {
        val fanOut = fanOut()
        val b = FakeSender()
        open(fanOut, "a", RecordSender { awaitCancellation() })
        open(fanOut, "b", b)

        offer(fanOut, PUSH_A)

        assertEquals(listOf(PUSH_A), b.pushedIds())
    }

    @Test
    fun `closed session`() = runTest {
        val fanOut = fanOut()
        val a = FakeSender()
        val b = FakeSender()
        open(fanOut, "a", a)
        open(fanOut, "b", b)
        offer(fanOut, PUSH_A)

        fanOut.closed("a")
        val settled = async { fanOut.settled("a") }
        fanOut.acknowledged("a", PUSH_A)
        offer(fanOut, PUSH_B)

        assertTrue(settled.isCompleted)
        assertEquals(listOf(PUSH_A), a.pushedIds())
        assertTrue("push acked" !in log)
        fanOut.acknowledged("b", PUSH_A)
        runCurrent()
        assertEquals(listOf(PUSH_A, PUSH_B), b.pushedIds())
    }

    @Test
    fun `acknowledgement of another session`() = runTest {
        val fanOut = fanOut()
        val a = FakeSender()
        open(fanOut, "a", a)
        open(fanOut, "b", FakeSender())
        offer(fanOut, PUSH_A)
        offer(fanOut, PUSH_B)

        fanOut.acknowledged("b", PUSH_A)
        runCurrent()

        assertEquals(listOf(PUSH_A), a.pushedIds())
    }

    @Test
    fun `blocked forgets the last notice`() = runTest {
        val fanOut = fanOut()
        val a = FakeSender()
        open(fanOut, "a", a)

        fanOut.blocked("a")
        offer(fanOut, PUSH_A)

        assertEquals(2, a.batches.last().size)
    }

    @Test
    fun `full channel`() = runTest {
        val fanOut = fanOut()
        open(fanOut, "a", FakeSender())
        source.gate = CompletableDeferred()

        repeat(20) { offer(fanOut, pushId(it)) }

        assertTrue("push skipped=busy" in log)
        finish()
    }

    @Test
    fun `identity of a wrong size`() = runTest {
        installation = ByteArray(0)
        val fanOut = fanOut()
        val a = FakeSender()
        open(fanOut, "a", a)
        offer(fanOut, PUSH_A)

        assertTrue(a.batches.isEmpty())
    }
}
