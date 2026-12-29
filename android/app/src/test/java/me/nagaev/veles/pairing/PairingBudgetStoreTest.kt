package me.nagaev.veles.pairing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class PairingBudgetStoreTest {
    @get:Rule val folder = TemporaryFolder()

    private lateinit var file: File

    @Before
    fun setUp() {
        file = File(folder.root, "no-backup/pairing-attempts")
    }

    private fun store(boot: Int?) = PairingBudgetStore(file, { boot })

    @Test
    fun sameBoot() {
        assertTrue(store(boot = 7).save(listOf(10, 20)))
        assertEquals(listOf(10L, 20L), store(boot = 7).load(now = 100))
    }

    @Test
    fun anotherBoot() {
        store(boot = 7).save(listOf(900_000))
        assertEquals(emptyList<Long>(), store(boot = 8).load(now = 5_000))
    }

    @Test
    fun noFile() = assertEquals(emptyList<Long>(), store(boot = 7).load(now = 5))

    @Test
    fun damaged() {
        write("x")
        assertEquals(List(5) { 1_000L }, store(boot = 7).load(now = 1_000))
    }

    @Test
    fun damagedIsReplacedOnce() {
        write("x")
        store(boot = 7).load(1_000)
        assertEquals(List(5) { 1_000L }, store(boot = 7).load(200_000))
    }

    @Test
    fun contentThatNoSaveWrites_isDamaged() {
        val damaged = listOf(
            "",
            "v2 7 10",
            "v1 x 10",
            "v1 7 ten",
            "v1 7 -1",
            "v1 7 20 10",
            "v1 7 10 10 10 10 10 10",
            "v1 7 1001",
            "v1 7 10\nv1 7 10",
        )
        for (content in damaged) {
            write(content)
            assertEquals(content, List(5) { 1_000L }, store(boot = 7).load(1_000))
        }
    }

    @Test
    fun aSaveReplacesTheFile() {
        store(boot = 7).save(listOf(10, 20))
        store(boot = 7).save(listOf(30))
        assertEquals(listOf(30L), store(boot = 7).load(100))
        assertEquals(listOf(file.name), file.parentFile!!.list()!!.toList())
    }

    @Test
    fun unknownBoot() {
        store(boot = 7).save(listOf(50))
        assertEquals(listOf(50L), store(boot = null).load(100))
        assertEquals(emptyList<Long>(), store(boot = null).load(40))
    }

    @Test
    fun savedWithoutABootCount_countsWhenNotInTheFuture() {
        store(boot = null).save(listOf(50))
        assertEquals(listOf(50L), store(boot = 7).load(100))
        assertEquals(emptyList<Long>(), store(boot = 7).load(40))
    }

    @Test
    fun unwritable() {
        file = File(folder.newFile("regular"), "pairing-attempts")
        assertFalse(store(boot = 7).save(listOf(1)))
    }

    private fun write(content: String) {
        file.parentFile!!.mkdirs()
        file.writeText(content)
    }
}
