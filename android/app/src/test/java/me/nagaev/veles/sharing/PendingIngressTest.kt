package me.nagaev.veles.sharing

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingIngressTest {
    private val subject = PendingIngress(IngressBudget())

    private fun accept(id: String, value: ByteArray = byteArrayOf(1, 2, 3), tracked: Boolean = false): PendingIngress.Entry {
        val admitted = subject.admit(id, value, tracked)
        return (admitted as PendingIngress.Admission.Accepted).entry
    }

    @Test fun closeErasesEveryWaitingCopyAndFreesItsSlot() {
        val source = byteArrayOf(1, 2, 3)
        val a = accept("a", source)
        val b = accept("b", source)

        subject.close()

        assertArrayEquals(ByteArray(3), a.bytes)
        assertArrayEquals(ByteArray(3), b.bytes)
        assertArrayEquals("the caller's array is not the copy", byteArrayOf(1, 2, 3), source)
        assertFalse(subject.take(a))
        assertFalse(subject.take(b))
    }

    @Test fun closeReportsOnlyTrackedEntries() {
        accept("a", tracked = true)
        accept("b")
        assertEquals(listOf(PendingIngress.Discarded("a", 3)), subject.close())
    }

    @Test fun takenEntryBelongsToTheCaller() {
        val entry = accept("a", tracked = true)
        assertTrue(subject.take(entry))
        assertFalse(subject.take(entry))
        assertEquals(emptyList<PendingIngress.Discarded>(), subject.close())
        assertArrayEquals(byteArrayOf(1, 2, 3), entry.bytes)
    }

    @Test fun admitAfterCloseCopiesNothing() {
        subject.close()
        assertEquals(PendingIngress.Admission.Closed, subject.admit("a", byteArrayOf(1), tracked = false))
    }

    @Test fun overLimitCopiesNothing() {
        val entries = (1..16).map { accept("a") }
        assertEquals(PendingIngress.Admission.OverLimit, subject.admit("a", byteArrayOf(1), tracked = false))
        for (id in listOf("b", "c", "d", "e", "f", "g", "h")) accept(id)
        assertEquals(PendingIngress.Admission.OverLimit, subject.admit("ninth", byteArrayOf(1), tracked = false))

        assertTrue(subject.take(entries.first()))
        entries.first().admission.release()
        accept("a")
    }

    @Test fun releaseAfterCloseIsHarmless() {
        val entry = accept("a")
        subject.close()
        entry.admission.release()
        entry.admission.release()
    }

    @Test fun secondCloseIsEmpty() {
        accept("a", tracked = true)
        subject.close()
        assertEquals(emptyList<PendingIngress.Discarded>(), subject.close())
    }
}
