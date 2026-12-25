package me.nagaev.veles.debugprobe

import me.nagaev.veles.sharing.SyntheticTransportFixture
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PeerTraceCommandsTest {
    @get:Rule val temporary = TemporaryFolder()
    private val results = mutableListOf<String>()
    private val folder by lazy { File(temporary.root, "peer-trace") }
    private val commands by lazy { PeerTraceCommands(folder, results::add) }

    @After
    fun reset() {
        SyntheticTransportFixture.telemetry = null
        SyntheticTransportFixture.occupiedSlots = 0
    }

    @Test
    fun `a valid run starts a trace under its id`() {
        commands.start("run-1")

        assertEquals("run-1", SyntheticTransportFixture.telemetry?.runId)
        assertEquals(listOf("trace started run=run-1"), results)
    }

    @Test
    fun `a run id that could leave the folder is refused`() {
        listOf("../x", "", "a".repeat(41), null).forEach(commands::start)

        assertNull(SyntheticTransportFixture.telemetry)
        assertEquals(List(4) { "trace refused" }, results)
    }

    @Test
    fun `save writes the trace and stops it`() {
        commands.start("run-1")
        SyntheticTransportFixture.telemetry?.connected("AA")

        commands.save()

        val saved = JSONObject(File(folder, "run-1.json").readText())
        assertEquals("run-1", saved.getString("run_id"))
        assertEquals(1, saved.getJSONArray("transport_events").length())
        assertEquals(1, saved.getJSONArray("telemetry_peers").length())
        assertFalse(saved.getBoolean("telemetry_truncated"))
        assertFalse(saved.getBoolean("server_closed"))
        assertNull(SyntheticTransportFixture.telemetry)
        assertEquals("trace saved run=run-1 peers=1 truncated=false", results.last())
    }

    @Test
    fun `save without a trace is refused`() {
        commands.save()

        assertEquals(listOf("trace refused"), results)
        assertFalse(folder.exists())
    }

    @Test
    fun `occupy takes zero to eight slots`() {
        commands.occupy("8")
        assertEquals(8, SyntheticTransportFixture.occupiedSlots)
        commands.occupy("0")
        assertEquals(0, SyntheticTransportFixture.occupiedSlots)
        assertEquals(listOf("slots occupied=8", "slots occupied=0"), results)
    }

    @Test
    fun `occupy refuses any other value`() {
        listOf("9", "-1", "x", null).forEach(commands::occupy)

        assertTrue(results.all { it == "slots refused" })
        assertEquals(4, results.size)
        assertEquals(0, SyntheticTransportFixture.occupiedSlots)
    }
}
