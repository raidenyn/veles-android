@file:Suppress("TooGenericExceptionCaught") // A debug receiver must never crash the app.

package me.nagaev.veles.debugprobe

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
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
import me.nagaev.veles.delivery.ID_PREFIX_CHARS
import me.nagaev.veles.delivery.PhoneState
import me.nagaev.veles.delivery.ShortLifetime
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.trust.AndroidIdentityKeyStore
import me.nagaev.veles.trust.IdentityKeyStore

/** Desktop delivery state for device checks. A result never holds a code, merchant or amount. */
internal class DeliveryCommands(
    private val coordinator: DesktopDeliveryCoordinator,
    private val settings: SettingsRepository,
    private val wallMillis: () -> Long = System::currentTimeMillis,
    private val elapsedMillis: () -> Long = SystemClock::elapsedRealtime,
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

    /** For the locked phone run: the clocks, the phone state and when each held event arrived and ends. */
    suspend fun times() {
        val (policy, state) = when (val decision = coordinator.observe()) {
            DeliveryDecision.Disabled -> return result("times disabled")
            is DeliveryDecision.Blocked -> decision.policy to decision.state
            is DeliveryDecision.Eligible -> decision.policy to decision.state
        }
        val events = coordinator.bufferedTimes().joinToString(",") { "${it.idPrefix}:${it.receivedAtMillis}:${it.expiresAtMillis}" }
        result("times wall=${wallMillis()} elapsed=${elapsedMillis()} ${state(policy, state)} events=$events")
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

    /** For the expiry checks: the lifetime of the events that arrive from now on. */
    fun setLifetime(seconds: String?) {
        val accepted = seconds?.toIntOrNull()?.takeIf(ShortLifetime::set)
        result("${ShortLifetime.REPLY} ${accepted?.let { "seconds=$it" } ?: "refused"}")
    }

    private fun DeliveryPolicy.wireName() = name.lowercase()

    private fun state(policy: DeliveryPolicy, state: PhoneState) = "policy=${policy.wireName()} interactive=${state.interactive} unlocked=${state.unlocked}"
}

/** For the key-loss run: the trust data stays and must then be unusable. */
internal fun dropIdentityKey(keys: IdentityKeyStore): String {
    if (keys.publicKey() == null) return "identity key missing"
    keys.delete()
    return "identity key dropped"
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
        val seconds = intent.getStringExtra(EXTRA_SECONDS)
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
                    ACTION_DELIVERY_TIMES -> commands.times()
                    ACTION_DELIVERY_LIFETIME -> commands.setLifetime(seconds)
                    ACTION_DROP_IDENTITY_KEY -> pending.setResultData(dropIdentityKey(AndroidIdentityKeyStore()))
                }
            } catch (e: Exception) {
                logger.d(PROBE_TAG, "delivery command failed: ${e.javaClass.simpleName}")
            } finally {
                pending.finish()
            }
        }
    }

    /** Refused while the sharing service is not running. */
    private fun dropNext(record: String?): String = if (DebugProbeRuntime.faults?.arm(record) == true) "drop armed=$record" else "drop refused"

    companion object {
        const val ACTION_DELIVERY_STATUS = "me.nagaev.veles.debug.DELIVERY_STATUS"
        const val ACTION_DELIVERY_POLICY = "me.nagaev.veles.debug.DELIVERY_POLICY"
        const val EXTRA_POLICY = "policy"
        const val ACTION_DROP_NEXT = "me.nagaev.veles.debug.DROP_NEXT"
        const val EXTRA_RECORD = "record"
        const val ACTION_DELIVERY_TIMES = "me.nagaev.veles.debug.DELIVERY_TIMES"
        const val ACTION_DELIVERY_LIFETIME = "me.nagaev.veles.debug.DELIVERY_LIFETIME"
        const val EXTRA_SECONDS = "seconds"
        const val ACTION_DROP_IDENTITY_KEY = "me.nagaev.veles.debug.DROP_IDENTITY_KEY"
    }
}
