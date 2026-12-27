package me.nagaev.veles.common

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class SeededInputTest {
    private fun inputs(seed: Long): List<ByteArray> {
        val input = SeededInput(seed)
        return List(50) { if (it % 2 == 0) input.bytes(64) else input.mutate(byteArrayOf(1, 2, 3, 4)) }
    }

    @Test fun theSameSeedGivesTheSameInputs() {
        inputs(7).zip(inputs(7)).forEach { (first, second) -> assertArrayEquals(first, second) }
    }

    @Test fun aChangedMessageDiffersFromTheValidOne() {
        val valid = byteArrayOf(0, 0, 0)
        val input = SeededInput(3)
        repeat(1_000) { assertFalse(valid.contentEquals(input.mutate(valid))) }
    }

    @Test fun aFailingRunNamesSeedRunAndInput() {
        val failure = assertThrows(AssertionError::class.java) {
            campaign("sample", 11, 5) { input, run ->
                input.mutate(byteArrayOf(9, 9))
                check(run < 2)
            }
        }
        val message = failure.message.orEmpty()
        assertTrue(message, message.startsWith("campaign sample seed=11 run=2 input="))
    }
}
