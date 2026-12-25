@file:OptIn(ExperimentalCoroutinesApi::class)

package me.nagaev.veles.delivery

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.session.RecordSender
import me.nagaev.veles.session.RecordType
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

private val NOTICE = listOf(RecordType.PHONE_POLICY_STATE.wire)
private val PUSH = listOf(RecordType.PUSH_EVENT.wire)

class PushSessionTest {
    private val source = FakeSource()
    private val log = mutableListOf<String>()
    private var allowed = true

    private fun TestScope.session(sender: RecordSender): PushSession {
        val session = PushSession(PUSH_INSTALLATION, sender, source, { allowed }, { testScheduler.currentTime }, { log += it })
        backgroundScope.launch { session.run() }
        runCurrent()
        return session
    }

    private fun TestScope.offer(session: PushSession, id: String) {
        session.add(id)
        runCurrent()
    }

    private fun TestScope.advance(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    @Test
    fun `notice comes first`() = runTest {
        val sender = FakeSender()
        session(sender)
        assertEquals(listOf(NOTICE), sender.types)

        source.enabled = false
        val silent = FakeSender()
        session(silent)
        assertTrue(silent.batches.isEmpty())
    }

    @Test
    fun `push carries the lifetime left now`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        offer(session, PUSH_A)
        source.lifetime = 589
        advance(10_000)

        val bodies = sender.pushed()
        assertArrayEquals(OtpRecordCodec.pushEvent(PUSH_INSTALLATION, liveEvent(PUSH_A, 599)), bodies[0])
        assertArrayEquals(OtpRecordCodec.pushEvent(PUSH_INSTALLATION, liveEvent(PUSH_A, 589)), bodies[1])
        assertEquals(listOf("push sent", "push repeated"), log)
    }

    @Test
    fun `no second notice without a change`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        offer(session, PUSH_A)
        session.acknowledge(PUSH_A)
        offer(session, PUSH_B)
        session.acknowledge(PUSH_B)
        source.state = PhoneState(interactive = true, unlocked = false)
        offer(session, PUSH_C)

        assertEquals(listOf(NOTICE, PUSH, PUSH, NOTICE + PUSH), sender.types)
    }

    @Test
    fun `new notice after a blocked pull`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        session.forgetNotice()
        offer(session, PUSH_A)

        assertEquals(listOf(NOTICE, NOTICE + PUSH), sender.types)
    }

    @Test
    fun `blocked before its turn`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        offer(session, PUSH_A)
        offer(session, PUSH_B)
        source.blocked = true
        session.acknowledge(PUSH_A)
        runCurrent()

        assertEquals(listOf(PUSH_A), sender.pushedIds())
        assertEquals("push dropped=blocked", log.last())
    }

    @Test
    fun `blocked before a repeat`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        offer(session, PUSH_A)
        source.blocked = true
        advance(10_000)
        val settled = async { session.settled() }
        runCurrent()

        assertEquals(listOf(PUSH_A), sender.pushedIds())
        assertTrue(settled.isCompleted)
    }

    @Test
    fun `gone event is skipped`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        source.gone += PUSH_B
        offer(session, PUSH_B)
        offer(session, PUSH_C)

        assertEquals(listOf(PUSH_C), sender.pushedIds())
    }

    @Test
    fun `held back`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        allowed = false
        offer(session, PUSH_A)

        assertTrue(sender.pushed().isEmpty())
        assertEquals("push dropped=held", log.last())
    }

    @Test
    fun `acknowledged inside the send`() = runTest {
        lateinit var session: PushSession
        val sender = FakeSender { batch -> if (batch.any { it.type == RecordType.PUSH_EVENT.wire }) session.acknowledge(PUSH_A) }
        session = session(sender)
        offer(session, PUSH_A)
        advance(60_000)

        assertEquals(listOf(PUSH_A), sender.pushedIds())
    }

    @Test
    fun `refused send`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        sender.refuse = true
        offer(session, PUSH_A)
        val settled = async { session.settled() }
        runCurrent()

        assertTrue(settled.isCompleted)
        assertEquals("push dropped=unsent", log.last())
        sender.refuse = false
        advance(60_000)
        assertTrue(sender.pushed().isEmpty())
    }

    @Test
    fun `settings failure`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        source.failure = IOException("123456")
        offer(session, PUSH_A)
        source.failure = null
        offer(session, PUSH_B)

        assertEquals(listOf(PUSH_B), sender.pushedIds())
        assertEquals("push failed=IOException", log.first())
        assertFalse(log.any { "123456" in it })
    }

    @Test
    fun `three repeats, then the next event`() = runTest {
        val sender = FakeSender()
        val session = session(sender)
        offer(session, PUSH_A)
        offer(session, PUSH_B)
        repeat(3) { advance(10_000) }
        assertEquals(List(4) { PUSH_A }, sender.pushedIds())

        advance(10_000)

        assertEquals(List(4) { PUSH_A } + PUSH_B, sender.pushedIds())
        assertTrue("push dropped=unacknowledged" in log)
    }

    @Test
    fun `no wake-ups while idle`() = runTest {
        val sender = FakeSender()
        session(sender)

        advanceTimeBy(3_600_000)
        val before = testScheduler.currentTime
        testScheduler.advanceUntilIdle()

        assertEquals(before, testScheduler.currentTime)
        assertEquals(1, sender.batches.size)
    }
}
