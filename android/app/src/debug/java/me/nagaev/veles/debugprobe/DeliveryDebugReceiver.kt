@file:Suppress("TooGenericExceptionCaught") // A debug receiver must never crash the app.

package me.nagaev.veles.debugprobe

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.delivery.DeliveryDecision
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.delivery.DesktopDeliveryCoordinator
import me.nagaev.veles.delivery.PhoneState
import me.nagaev.veles.settings.SettingsRepository

/** Bounded prefix: enough to tell events apart, never a full reference. */
private const val ID_PREFIX_CHARS = 8

/** Desktop delivery state for device checks. A result never holds a code, merchant or amount. */
internal class DeliveryCommands(
    private val coordinator: DesktopDeliveryCoordinator,
    private val settings: SettingsRepository,
    private val result: (String) -> Unit,
) {
    suspend fun status() {
        result(
            when (val decision = coordinator.recentEvents()) {
                DeliveryDecision.Disabled -> "delivery disabled buffered=${coordinator.bufferedCount()}"
                is DeliveryDecision.Blocked ->
                    "delivery blocked ${state(decision.policy, decision.state)} buffered=${coordinator.bufferedCount()}"
                is DeliveryDecision.Eligible -> {
                    val events = decision.events.joinToString(",") {
                        "${it.event.id.take(ID_PREFIX_CHARS)}:${it.remainingLifetimeSeconds}"
                    }
                    "delivery eligible ${state(decision.policy, decision.state)} " +
                        "buffered=${decision.events.size} events=$events"
                }
            },
        )
    }

    suspend fun setPolicy(name: String?) {
        val policy = DeliveryPolicy.entries.firstOrNull { it.wireName() == name }
        if (policy == null) {
            result("delivery policy refused")
            return
        }
        settings.setDeliveryPolicy(policy)
        result("delivery policy=${policy.wireName()}")
    }

    private fun DeliveryPolicy.wireName() = name.lowercase()

    private fun state(policy: DeliveryPolicy, state: PhoneState) = "policy=${policy.wireName()} interactive=${state.interactive} unlocked=${state.unlocked}"
}

@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface DeliveryDebugEntryPoint {
    fun desktopDeliveryCoordinator(): DesktopDeliveryCoordinator

    fun settingsRepository(): SettingsRepository

    fun velesLog(): VelesLog
}

/** Shell-only (`android.permission.DUMP`), like [ProbeReceiver]. */
class DeliveryDebugReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        val action = intent?.action ?: return
        if (context == null) return
        val policy = intent.getStringExtra(EXTRA_POLICY)
        val record = intent.getStringExtra(EXTRA_RECORD)
        val entryPoint = EntryPointAccessors.fromApplication(
            context.applicationContext,
            DeliveryDebugEntryPoint::class.java,
        )
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            val logger = entryPoint.velesLog()
            try {
                val commands = DeliveryCommands(entryPoint.desktopDeliveryCoordinator(), entryPoint.settingsRepository()) {
                    pending.setResultData(it)
                    logger.d(PROBE_TAG, it)
                }
                when (action) {
                    ACTION_DELIVERY_STATUS -> commands.status()
                    ACTION_DELIVERY_POLICY -> commands.setPolicy(policy)
                    ACTION_DROP_NEXT -> pending.setResultData(dropNext(record))
                }
            } catch (e: Exception) {
                logger.d(PROBE_TAG, "delivery command failed: ${e.javaClass.simpleName}")
            } finally {
                pending.finish()
            }
        }
    }

    /** Refused while the sharing service is not running. */
    private fun dropNext(record: String?): String =
        if (DebugProbeRuntime.faults?.arm(record) == true) "drop armed=$record" else "drop refused"

    companion object {
        const val ACTION_DELIVERY_STATUS = "me.nagaev.veles.debug.DELIVERY_STATUS"
        const val ACTION_DELIVERY_POLICY = "me.nagaev.veles.debug.DELIVERY_POLICY"
        const val EXTRA_POLICY = "policy"
        const val ACTION_DROP_NEXT = "me.nagaev.veles.debug.DROP_NEXT"
        const val EXTRA_RECORD = "record"
    }
}
