package me.nagaev.veles.sharing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class IngressBudgetTest {
    @Test fun floodCannotExhaustOtherClientsOrOutliveClose() {
        val budget = IngressBudget()
        repeat(16) { assertTrue(budget.acquire("a")) }
        assertFalse(budget.acquire("a"))
        assertTrue(budget.acquire("b"))
        budget.release("a")
        assertTrue(budget.acquire("a"))
        for (id in listOf("c", "d", "e", "f", "g", "h")) assertTrue(budget.acquire(id))
        assertFalse(budget.acquire("ninth"))
        budget.close()
        assertFalse(budget.acquire("a"))
    }

    @Test fun payloadBoundIsExactly64KiB() {
        assertEquals(65_536, IngressBudget.MAX_PAYLOAD_BYTES)
        val budget = IngressBudget()
        var admitted = 0
        for (peer in 1..8) repeat(16) { if (budget.acquire("p$peer")) admitted++ }
        assertEquals(128, admitted)
        assertFalse(budget.acquire("p1"))
        assertFalse(budget.acquire("p9"))
    }
}
