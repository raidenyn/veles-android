package me.nagaev.veles.delivery

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.common.di.ApplicationScope
import me.nagaev.veles.otp.handlers.OtpMessage
import me.nagaev.veles.otp.handlers.OtpMessageHandler
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.trust.TrustEncoding
import java.security.SecureRandom
import javax.inject.Inject
import javax.inject.Singleton

private const val TAG = "DesktopDelivery"
private const val ID_BYTES = 16

/** `delay` does not run while the phone sleeps, so the purge loop looks again at least this often. */
private const val MAX_PURGE_STEP_MILLIS = 30_000L

/**
 * Holds matched OTPs for a paired desktop while sharing is enabled, and says whether they may be
 * delivered now. Nothing is persisted, and nothing about a message is logged.
 */
@Singleton
class DesktopDeliveryCoordinator @Inject constructor(
    private val settings: SettingsRepository,
    private val phone: PhoneStateSource,
    clock: DeliveryClock,
    @ApplicationScope private val scope: CoroutineScope,
    private val log: VelesLog,
) : OtpMessageHandler {
    private val lock = Any()
    private val random = SecureRandom()

    // Guarded by lock.
    private val buffer = OtpEventBuffer(clock) {
        TrustEncoding.hex(ByteArray(ID_BYTES).also(random::nextBytes))
    }
    private var enabled = false
    private var purgeJob: Job? = null

    /** Disabling clears the buffer before this returns. */
    fun onSharingEnabledChanged(enabled: Boolean) {
        synchronized(lock) {
            this.enabled = enabled
            if (!enabled) {
                buffer.clear()
                purgeJob?.cancel()
                purgeJob = null
            }
        }
    }

    override fun onOtpMessageReceived(message: OtpMessage) {
        val result = synchronized(lock) {
            if (!enabled) return
            buffer.offer(message).also {
                if (it == OfferResult.ADDED && purgeJob == null) purgeJob = scope.launch { purgeLoop() }
            }
        }
        log.d(TAG, "offer $result")
    }

    /** All live events, if they may be delivered now. */
    suspend fun recentEvents(): DeliveryDecision = decide { live() }

    /** Like [recentEvents] for one event; empty when the id is unknown, evicted or expired. */
    suspend fun event(id: String): DeliveryDecision = decide { listOfNotNull(live(id)) }

    fun bufferedCount(): Int = synchronized(lock) { buffer.purge() }

    private suspend fun decide(select: OtpEventBuffer.() -> List<LiveOtpEvent>): DeliveryDecision {
        val policy = settings.currentDeliveryPolicy()
        val state = phone.current()
        return synchronized(lock) {
            buffer.purge()
            when {
                !enabled -> DeliveryDecision.Disabled
                !policy.allows(state) -> DeliveryDecision.Blocked(policy, state)
                else -> DeliveryDecision.Eligible(policy, state, buffer.select())
            }
        }
    }

    private suspend fun purgeLoop() {
        val job = currentCoroutineContext().job
        while (true) {
            val wait = synchronized(lock) {
                job.ensureActive() // a cancelled loop must not touch newer state
                buffer.millisToNextExpiry().also { if (it == null) purgeJob = null }
            }
            if (wait == null) {
                log.d(TAG, "purged retained=0")
                return
            }
            delay(minOf(wait, MAX_PURGE_STEP_MILLIS))
        }
    }
}
