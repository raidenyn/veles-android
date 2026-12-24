package me.nagaev.veles.delivery

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushQueueTest {
    private var now = 0L
    private val queue = PushQueue { now }

    private fun sendDue(): String = checkNotNull(queue.due()).also { queue.sent(it) }

    @Test
    fun `first id is due at once`() {
        assertTrue(queue.add("a"))
        assertEquals("a", queue.due())
        assertEquals("a", queue.due())
    }

    @Test
    fun `one unanswered push at a time`() {
        queue.add("a")
        sendDue()
        queue.add("b")
        assertNull(queue.due())
        assertTrue(queue.settle("a"))
        assertEquals("b", queue.due())
    }

    @Test
    fun `repeats after ten seconds`() {
        queue.add("a")
        assertEquals(1, queue.sent("a"))
        now = 9_999
        assertNull(queue.due())
        now = 10_000
        assertEquals("a", queue.due())
        assertEquals(2, queue.sent("a"))
    }

    @Test
    fun `gives up after three repeats`() {
        queue.add("a")
        queue.add("b")
        for (time in listOf(0L, 10_000L, 20_000L, 30_000L)) {
            now = time
            assertEquals("a", sendDue())
        }
        now = 39_999
        assertNull(queue.giveUp())
        now = 40_000
        assertNull(queue.due())
        assertEquals("a", queue.giveUp())
        assertEquals("b", queue.due())
    }

    @Test
    fun `seventeenth id is refused`() {
        queue.add("0")
        sendDue()
        for (index in 1..15) assertTrue(queue.add("$index"))
        assertFalse(queue.add("16"))
        queue.settle("0")
        for (index in 1..15) {
            assertEquals("$index", sendDue())
            queue.settle("$index")
        }
        assertNull(queue.due())
    }

    @Test
    fun `known id is not added twice`() {
        assertTrue(queue.add("a"))
        assertTrue(queue.add("a"))
        sendDue()
        assertTrue(queue.add("a"))
        queue.settle("a")
        assertNull(queue.due())
    }

    @Test
    fun `settle of a waiting id`() {
        queue.add("a")
        queue.add("b")
        sendDue()
        assertFalse(queue.settle("b"))
        queue.settle("a")
        assertNull(queue.due())
    }

    @Test
    fun `settle of an unknown id`() {
        queue.add("a")
        assertFalse(queue.settle("x"))
        assertEquals("a", queue.due())
    }

    @Test
    fun `idle follows the unanswered push`() {
        assertTrue(queue.idle.value)
        for (end in listOf<(String) -> Unit>({ queue.settle(it) }, { queue.drop(it) })) {
            queue.add("a")
            queue.sent("a")
            assertFalse(queue.idle.value)
            end("a")
            assertTrue(queue.idle.value)
        }
        queue.add("a")
        repeat(4) {
            queue.sent("a")
            now += 10_000
        }
        assertEquals("a", queue.giveUp())
        assertTrue(queue.idle.value)
    }

    @Test
    fun `closed queue stays empty`() {
        queue.add("a")
        queue.sent("a")
        queue.close()
        assertTrue(queue.idle.value)
        assertFalse(queue.add("b"))
        assertNull(queue.due())
        assertEquals(0, queue.sent("a"))
        assertTrue(queue.idle.value)
    }
}
