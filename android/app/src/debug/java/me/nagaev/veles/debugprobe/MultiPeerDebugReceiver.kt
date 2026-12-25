@file:Suppress("TooGenericExceptionCaught") // A debug receiver must never crash the app.

package me.nagaev.veles.debugprobe

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dagger.hilt.android.EntryPointAccessors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.nagaev.veles.sharing.SyntheticTransportFixture
import me.nagaev.veles.sharing.TransportTelemetry
import me.nagaev.veles.sharing.TransportTelemetryJson
import org.json.JSONArray
import java.io.File

private val RUN_ID = Regex("[a-z0-9-]{1,40}")
private val SLOTS = 0..8

/** Hash-only transport traces and occupied slots for checks with several computers. */
internal class PeerTraceCommands(private val folder: File, private val result: (String) -> Unit) {
    fun start(run: String?) {
        if (run == null || !RUN_ID.matches(run)) {
            result("trace refused")
            return
        }
        SyntheticTransportFixture.telemetry = TransportTelemetry(run)
        result("trace started run=$run")
    }

    fun save() {
        val telemetry = SyntheticTransportFixture.telemetry
        if (telemetry == null) {
            result("trace refused")
            return
        }
        val snapshot = telemetry.snapshot()
        SyntheticTransportFixture.telemetry = null
        val none = JSONArray()
        val output = TransportTelemetryJson.finalOutput(snapshot.runId, "saved", null, none, none, none, snapshot)
            // The server runs on: only a capture of a closed server is final.
            .put("server_closed", false)
        folder.mkdirs()
        File(folder, "${snapshot.runId}.json").writeText(output.toString())
        result("trace saved run=${snapshot.runId} peers=${snapshot.peers.size} truncated=${snapshot.truncated}")
    }

    fun occupy(slots: String?) {
        val count = slots?.toIntOrNull()
        if (count == null || count !in SLOTS) {
            result("slots refused")
            return
        }
        SyntheticTransportFixture.occupiedSlots = count
        result("slots occupied=$count")
    }
}

/** Shell-only (`android.permission.DUMP`), like [ProbeReceiver]. */
class MultiPeerDebugReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        val action = intent?.action ?: return
        if (context == null) return
        val run = intent.getStringExtra(EXTRA_RUN)
        val slots = intent.getStringExtra(EXTRA_SLOTS)
        val folder = File(context.filesDir, "peer-trace")
        val entryPoint = EntryPointAccessors.fromApplication(context.applicationContext, DeliveryDebugEntryPoint::class.java)
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            val logger = entryPoint.velesLog()
            try {
                val commands = PeerTraceCommands(folder) {
                    pending.setResultData(it)
                    logger.d(PROBE_TAG, it)
                }
                when (action) {
                    ACTION_TRACE_START -> commands.start(run)
                    ACTION_TRACE_SAVE -> commands.save()
                    ACTION_OCCUPY_SLOTS -> commands.occupy(slots)
                }
            } catch (e: Exception) {
                logger.d(PROBE_TAG, "peer trace command failed: ${e.javaClass.simpleName}")
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION_TRACE_START = "me.nagaev.veles.debug.PEER_TRACE_START"
        const val ACTION_TRACE_SAVE = "me.nagaev.veles.debug.PEER_TRACE_SAVE"
        const val ACTION_OCCUPY_SLOTS = "me.nagaev.veles.debug.OCCUPY_SLOTS"
        const val EXTRA_RUN = "run"
        const val EXTRA_SLOTS = "slots"
    }
}
