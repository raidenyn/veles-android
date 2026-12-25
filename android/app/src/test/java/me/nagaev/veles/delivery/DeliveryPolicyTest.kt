package me.nagaev.veles.delivery

import org.junit.Assert.assertEquals
import org.junit.Test

class DeliveryPolicyTest {
    @Test fun `each policy allows exactly its states`() {
        val states = listOf(false to false, false to true, true to false, true to true).map { PhoneState(it.first, it.second) }
        val allowed = DeliveryPolicy.entries.associateWith { policy -> states.filter(policy::allows) }

        assertEquals(listOf(PhoneState(true, true)), allowed[DeliveryPolicy.UNLOCKED_ONLY])
        assertEquals(listOf(PhoneState(true, false), PhoneState(true, true)), allowed[DeliveryPolicy.DISPLAY_ON])
        assertEquals(states, allowed[DeliveryPolicy.ALWAYS])
        assertEquals(3, allowed.size)
    }
}
