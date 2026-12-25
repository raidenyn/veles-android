package me.nagaev.veles.connections

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.nagaev.veles.R
import me.nagaev.veles.common.UiText
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.sharing.DesktopSharing
import me.nagaev.veles.sharing.PairingPhase
import me.nagaev.veles.sharing.RemoveOutcome
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustException
import me.nagaev.veles.trust.TrustStatus
import javax.inject.Inject

private const val TICK_MILLIS = 1_000L

@Suppress("TooManyFunctions") // One function per user action of the screen.
@HiltViewModel
internal class ConnectionsViewModel @Inject constructor(
    private val sharing: DesktopSharing,
    private val settings: SettingsRepository,
) : ViewModel(),
    ConnectionsActions {
    private val mutable = MutableStateFlow(
        ConnectionsState(
            enabled = sharing.enabled.value,
            availability = sharing.availability.value,
            trust = sharing.trustStatus.value,
            deviceRefused = sharing.deviceRefused.value,
        ),
    )
    val state: StateFlow<ConnectionsState> = mutable.asStateFlow()

    /** One read at a time, so an older result never replaces a newer one. */
    private val reading = Mutex()
    private var ticker: Job? = null

    init {
        viewModelScope.launch { sharing.enabled.collect { value -> mutable.update { it.copy(enabled = value) } } }
        viewModelScope.launch { sharing.availability.collect { value -> mutable.update { it.copy(availability = value) } } }
        viewModelScope.launch { sharing.deviceRefused.collect { value -> mutable.update { it.copy(deviceRefused = value) } } }
        viewModelScope.launch { settings.deliveryPolicy.collect { value -> mutable.update { it.copy(policy = value) } } }
        viewModelScope.launch {
            combine(sharing.changes, sharing.trustStatus) { _, trust -> trust }.collect { trust ->
                mutable.update { it.copy(trust = trust) }
                refreshPairing()
                reload()
            }
        }
    }

    private suspend fun reload() = reading.withLock {
        val devices = try {
            Devices.Loaded(sharing.devices())
        } catch (_: TrustException) {
            Devices.Unavailable
        }
        mutable.update { current ->
            val next = current.copy(devices = devices, trust = sharing.trustStatus.value)
            next.copy(
                detailsOf = next.detailsOf?.takeIf { id ->
                    devices is Devices.Loaded && devices.all.any { it.installationId == id }
                },
                confirm = next.confirm.takeUnless { it == Confirm.Reset && !next.trustError },
            )
        }
    }

    /** Reads the phase, and keeps reading it each second only while it can change by itself. */
    private fun refreshPairing() {
        val phase = sharing.pairing()
        mutable.update { it.copy(pairing = phase) }
        if (!phase.ticks() || ticker?.isActive == true) return
        ticker = viewModelScope.launch {
            var current = phase
            while (current.ticks()) {
                delay(TICK_MILLIS)
                current = sharing.pairing()
                mutable.update { it.copy(pairing = current) }
            }
        }
    }

    private fun PairingPhase.ticks() = this is PairingPhase.Open || this == PairingPhase.Finishing

    override fun setEnabled(value: Boolean) = if (value) sharing.start() else sharing.stop()

    override fun start() = sharing.start()

    fun recheck() {
        sharing.recheck()
        if (mutable.value.trustError) viewModelScope.launch { reload() }
    }

    override fun pair() {
        if (!mutable.value.canPair) return
        sharing.startPairing()
        refreshPairing()
    }

    override fun cancelPairing() {
        sharing.cancelPairing()
        refreshPairing()
    }

    override fun dismissPairing() {
        sharing.dismissPairing()
        refreshPairing()
    }

    /** The code of the open window, for on-screen text only. */
    fun code(): String? = sharing.pairingCode()

    override fun showDetails(id: String?) = mutable.update { it.copy(detailsOf = id) }

    override fun askRemove(peer: PeerSummary) = mutable.update { it.copy(confirm = Confirm.Remove(peer)) }

    /** Reads once more first: a failure that has passed must not lead to a destructive reset. */
    override fun askReset() {
        viewModelScope.launch {
            reload()
            mutable.update {
                val error = sharing.trustStatus.value != TrustStatus.OK || it.devices is Devices.Unavailable
                if (error) it.copy(confirm = Confirm.Reset) else it
            }
        }
    }

    override fun selectPolicy(policy: DeliveryPolicy) {
        if (policy == mutable.value.policy) return
        if (policy == DeliveryPolicy.ALWAYS) {
            mutable.update { it.copy(confirm = Confirm.AlwaysPolicy) }
        } else {
            viewModelScope.launch { settings.setDeliveryPolicy(policy) }
        }
    }

    override fun confirm() {
        val confirmed = mutable.value.confirm ?: return
        if (mutable.value.busy) return
        // The details of a device that is being removed must not come back behind the confirmation.
        mutable.update { it.copy(confirm = null, detailsOf = null) }
        when (confirmed) {
            Confirm.AlwaysPolicy -> viewModelScope.launch { settings.setDeliveryPolicy(DeliveryPolicy.ALWAYS) }
            Confirm.Reset -> destructive {
                if (sharing.reset()) R.string.connections_reset_done else R.string.connections_reset_error
            }
            is Confirm.Remove -> destructive {
                when (sharing.remove(confirmed.peer.installationId)) {
                    RemoveOutcome.REMOVED_BOTH -> R.string.connections_removed_both
                    RemoveOutcome.REMOVED_HERE -> R.string.connections_removed_here
                    RemoveOutcome.FAILED -> R.string.connections_remove_failed
                }
            }
        }
    }

    private fun destructive(action: suspend () -> Int) {
        mutable.update { it.copy(busy = true, notice = null) }
        viewModelScope.launch {
            val notice = action()
            mutable.update { it.copy(busy = false, notice = UiText.Res(notice)) }
            reload()
        }
    }

    override fun cancelConfirm() = mutable.update { it.copy(confirm = null) }

    override fun dismissNotice() = mutable.update { it.copy(notice = null) }

    override fun onCleared() {
        val phase = sharing.pairing()
        if (phase != PairingPhase.Idle && !phase.ticks()) sharing.dismissPairing()
    }
}
