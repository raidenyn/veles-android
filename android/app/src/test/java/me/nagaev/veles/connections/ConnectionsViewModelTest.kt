package me.nagaev.veles.connections

import androidx.lifecycle.ViewModelStore
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.nagaev.veles.R
import me.nagaev.veles.common.UiText
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.sharing.DesktopSharing
import me.nagaev.veles.sharing.PairingPhase
import me.nagaev.veles.sharing.RemoveOutcome
import me.nagaev.veles.sharing.SharingAvailability
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustState
import me.nagaev.veles.trust.TrustStatus
import me.nagaev.veles.trust.TrustStoreException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val FINGERPRINT_LENGTH = 64

private fun peer(id: String, connected: Boolean = false): PeerSummary {
    val fingerprint = "a".repeat(FINGERPRINT_LENGTH)
    return PeerSummary(id, "label $id", fingerprint, 1, TrustState.ACTIVE, 0L, null, connected)
}

internal class FakeDesktopSharing : DesktopSharing {
    override val enabled = MutableStateFlow(false)
    override val availability = MutableStateFlow(SharingAvailability.Disabled)
    override val trustStatus = MutableStateFlow(TrustStatus.OK)
    override val deviceRefused = MutableStateFlow(false)
    override val changes = MutableStateFlow(0L)

    var phase: () -> PairingPhase = { PairingPhase.Idle }
    var code: String? = null
    var peers = listOf(peer("aa"))
    var failure: TrustStoreException? = null
    var publishOnRead: TrustStatus? = null
    var removal = RemoveOutcome.REMOVED_HERE
    var resetResult = true
    var gate: CompletableDeferred<Unit>? = null
    val calls = mutableListOf<String>()
    var reads = 0
    var phaseReads = 0

    fun change() {
        changes.value += 1
    }

    override fun start() {
        calls += "start"
    }

    override fun stop() {
        calls += "stop"
    }

    override fun recheck() {
        calls += "recheck"
    }

    override fun pairing(): PairingPhase {
        phaseReads += 1
        return phase()
    }

    override fun pairingCode() = code

    override fun startPairing(): Boolean {
        calls += "pair"
        return true
    }

    override fun cancelPairing() {
        calls += "cancelPairing"
    }

    override fun dismissPairing() {
        calls += "dismissPairing"
    }

    override suspend fun devices(): List<PeerSummary> {
        reads += 1
        failure?.let {
            trustStatus.value = TrustStatus.RE_PAIR_REQUIRED
            throw it
        }
        publishOnRead?.let { trustStatus.value = it }
        return peers
    }

    override suspend fun remove(peerId: String): RemoveOutcome {
        calls += "remove:$peerId"
        gate?.await()
        return removal
    }

    override suspend fun reset(): Boolean {
        calls += "reset"
        gate?.await()
        return resetResult
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class ConnectionsViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private val sharing = FakeDesktopSharing()
    private val policy = MutableStateFlow(DeliveryPolicy.UNLOCKED_ONLY)
    private val stored = mutableListOf<DeliveryPolicy>()
    private val settings = mockk<SettingsRepository> {
        every { deliveryPolicy } returns policy
        coEvery { setDeliveryPolicy(any()) } answers {
            stored += firstArg<DeliveryPolicy>()
            policy.value = firstArg()
        }
    }

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.viewModel() = ConnectionsViewModel(sharing, settings).also { runCurrent() }

    private fun test(block: suspend TestScope.() -> Unit) = runTest(dispatcher) { block() }

    private fun TestScope.state(vm: ConnectionsViewModel): ConnectionsState {
        runCurrent()
        return vm.state.value
    }

    @Test fun switchFollowsThePreferenceOnly() = test {
        sharing.enabled.value = true
        sharing.availability.value = SharingAvailability.BluetoothOff
        val state = state(viewModel())
        assertTrue(state.enabled)
        assertEquals(Fix.ENABLE_BLUETOOTH, state.fix)
    }

    @Test fun fixForEachState() = test {
        val vm = viewModel()
        fun fixFor(availability: SharingAvailability, enabled: Boolean = true): Fix? {
            sharing.availability.value = availability
            sharing.enabled.value = enabled
            return state(vm).fix
        }
        assertEquals(Fix.REQUEST_PERMISSION, fixFor(SharingAvailability.PermissionRequired))
        assertEquals(Fix.ENABLE_BLUETOOTH, fixFor(SharingAvailability.BluetoothOff))
        assertEquals(Fix.START, fixFor(SharingAvailability.Failed))
        assertEquals(Fix.START, fixFor(SharingAvailability.Disabled))
        assertNull(fixFor(SharingAvailability.Disabled, enabled = false))
        assertNull(fixFor(SharingAvailability.Unsupported))
        assertNull(fixFor(SharingAvailability.Starting))
        assertNull(fixFor(SharingAvailability.Advertising))
    }

    @Test fun refusedDeviceFollowsTheSharingState() = test {
        sharing.deviceRefused.value = true
        val vm = viewModel()
        assertTrue(state(vm).deviceRefused)
        sharing.deviceRefused.value = false
        assertFalse(state(vm).deviceRefused)
        sharing.deviceRefused.value = true
        assertTrue(state(vm).deviceRefused)
    }

    @Test fun pairNeedsRunningSharing() = test {
        val vm = viewModel()
        vm.pair()
        assertFalse("pair" in sharing.calls)
    }

    @Test fun countdownTicksEachSecond() = test {
        sharing.availability.value = SharingAvailability.Advertising
        sharing.phase = {
            val left = 300_000L - testScheduler.currentTime
            if (testScheduler.currentTime >= 5_000L) PairingPhase.Expired else PairingPhase.Open(1, left)
        }
        val vm = viewModel()
        advanceTimeBy(2_000)
        assertEquals(PairingPhase.Open(1, 298_000L), state(vm).pairing)
        advanceTimeBy(4_000)
        assertEquals(PairingPhase.Expired, state(vm).pairing)
        val reads = sharing.phaseReads
        advanceTimeBy(10_000)
        runCurrent()
        assertEquals(reads, sharing.phaseReads)
    }

    @Test fun returningToAnOpenWindowTicks() = test {
        sharing.phase = { PairingPhase.Open(1, 300_000L - testScheduler.currentTime) }
        val vm = viewModel()
        advanceTimeBy(1_000)
        assertEquals(PairingPhase.Open(1, 299_000L), state(vm).pairing)
        ViewModelStore().apply { put("vm", vm) }.clear()
    }

    @Test fun codeIsNotInTheState() = test {
        sharing.code = "042917"
        sharing.phase = { PairingPhase.Open(1, 1_000L) }
        val vm = viewModel()
        assertEquals("042917", vm.code())
        assertFalse(vm.state.value.toString().contains("042917"))
        ViewModelStore().apply { put("vm", vm) }.clear()
    }

    @Test fun devicesReloadOnChange() = test {
        val vm = viewModel()
        assertEquals(1, sharing.reads)
        sharing.peers = listOf(peer("aa"), peer("bb", connected = true))
        sharing.change()
        assertEquals(Devices.Loaded(sharing.peers), state(vm).devices)
        assertEquals(2, sharing.reads)
    }

    @Test fun idleScreenReadsOnce() = test {
        viewModel()
        advanceTimeBy(60_000)
        runCurrent()
        assertEquals(1, sharing.reads)
    }

    @Test fun unreadableTrustIsNotAnEmptyList() = test {
        sharing.availability.value = SharingAvailability.Advertising
        sharing.failure = TrustStoreException()
        val state = state(viewModel())
        assertEquals(Devices.Unavailable, state.devices)
        assertTrue(state.trustError)
        assertFalse(state.canPair)
    }

    @Test fun readableAgainClearsTheError() = test {
        sharing.availability.value = SharingAvailability.Advertising
        sharing.failure = TrustStoreException()
        val vm = viewModel()
        sharing.failure = null
        sharing.publishOnRead = TrustStatus.OK
        sharing.change()
        val state = state(vm)
        assertEquals(Devices.Loaded(sharing.peers), state.devices)
        assertFalse(state.trustError)
        assertTrue(state.canPair)
    }

    private fun TestScope.failedViewModel(): ConnectionsViewModel {
        sharing.failure = TrustStoreException()
        return viewModel().also { runCurrent() }
    }

    @Test fun returnReadsTrustAgain() = test {
        val vm = failedViewModel()
        sharing.failure = null
        sharing.publishOnRead = TrustStatus.OK
        vm.recheck()
        val state = state(vm)
        assertEquals(Devices.Loaded(sharing.peers), state.devices)
        assertFalse(state.trustError)

        val reads = sharing.reads
        vm.recheck()
        runCurrent()
        assertEquals(reads, sharing.reads)
    }

    @Test fun resetIsNotOfferedForReadableTrust() = test {
        val vm = failedViewModel()
        vm.askReset()
        assertEquals(Confirm.Reset, state(vm).confirm)
        vm.cancelConfirm()

        sharing.failure = null
        sharing.publishOnRead = TrustStatus.OK
        vm.askReset()
        val state = state(vm)
        assertNull(state.confirm)
        assertFalse(state.trustError)
    }

    @Test fun aFailedResetIsOfferedAgain() = test {
        sharing.trustStatus.value = TrustStatus.RE_PAIR_REQUIRED
        val vm = viewModel()
        vm.askReset()
        assertEquals(Confirm.Reset, state(vm).confirm)
    }

    @Test fun openResetDialogClosesWhenTrustIsReadable() = test {
        val vm = failedViewModel()
        vm.askReset()
        runCurrent()
        sharing.failure = null
        sharing.publishOnRead = TrustStatus.OK
        vm.recheck()
        assertNull(state(vm).confirm)
        assertFalse("reset" in sharing.calls)
    }

    @Test fun failedResetKeepsTheError() = test {
        sharing.availability.value = SharingAvailability.Advertising
        sharing.trustStatus.value = TrustStatus.RE_PAIR_REQUIRED
        val state = state(viewModel())
        assertTrue(state.devices is Devices.Loaded)
        assertTrue(state.trustError)
        assertFalse(state.canPair)
    }

    @Test fun removalNeedsConfirmation() = test {
        val vm = viewModel()
        vm.askRemove(peer("aa"))
        vm.cancelConfirm()
        runCurrent()
        assertFalse(sharing.calls.any { it.startsWith("remove") })

        mapOf(
            RemoveOutcome.REMOVED_BOTH to R.string.connections_removed_both,
            RemoveOutcome.REMOVED_HERE to R.string.connections_removed_here,
            RemoveOutcome.FAILED to R.string.connections_remove_failed,
        ).forEach { (outcome, text) ->
            sharing.calls.clear()
            sharing.removal = outcome
            sharing.gate = CompletableDeferred()
            vm.askRemove(peer("aa"))
            vm.confirm()
            assertTrue(state(vm).busy)
            sharing.gate!!.complete(Unit)
            val done = state(vm)
            assertEquals(listOf("remove:aa"), sharing.calls)
            assertFalse(done.busy)
            assertEquals(UiText.Res(text), done.notice)
        }
        vm.dismissNotice()
        assertNull(state(vm).notice)
    }

    @Test fun confirmedRemovalClosesTheDetails() = test {
        sharing.gate = CompletableDeferred()
        val vm = viewModel()
        vm.showDetails("aa")
        vm.askRemove(peer("aa"))
        vm.confirm()
        assertNull(state(vm).detailsOf)
        sharing.gate!!.complete(Unit)
    }

    @Test fun doubleConfirmRemovesOnce() = test {
        sharing.gate = CompletableDeferred()
        val vm = viewModel()
        vm.askRemove(peer("aa"))
        vm.confirm()
        vm.confirm()
        sharing.gate!!.complete(Unit)
        runCurrent()
        assertEquals(1, sharing.calls.count { it == "remove:aa" })
    }

    @Test fun resetNeedsConfirmation() = test {
        val vm = failedViewModel()
        vm.askReset()
        runCurrent()
        assertFalse("reset" in sharing.calls)
        vm.confirm()
        assertEquals(UiText.Res(R.string.connections_reset_done), state(vm).notice)

        sharing.resetResult = false
        vm.askReset()
        runCurrent()
        vm.confirm()
        assertEquals(UiText.Res(R.string.connections_reset_error), state(vm).notice)
    }

    @Test fun alwaysNeedsConfirmation() = test {
        val vm = viewModel()
        vm.selectPolicy(DeliveryPolicy.ALWAYS)
        assertEquals(Confirm.AlwaysPolicy, state(vm).confirm)
        vm.cancelConfirm()
        runCurrent()
        assertTrue(stored.isEmpty())
        vm.selectPolicy(DeliveryPolicy.ALWAYS)
        vm.confirm()
        assertEquals(DeliveryPolicy.ALWAYS, state(vm).policy)
        vm.selectPolicy(DeliveryPolicy.DISPLAY_ON)
        assertEquals(DeliveryPolicy.DISPLAY_ON, state(vm).policy)
        assertEquals(listOf(DeliveryPolicy.ALWAYS, DeliveryPolicy.DISPLAY_ON), stored)
    }

    @Test fun detailsCloseWhenTheDeviceIsGone() = test {
        val vm = viewModel()
        vm.showDetails("aa")
        assertEquals("aa", state(vm).detailsOf)
        sharing.peers = emptyList()
        sharing.change()
        assertNull(state(vm).detailsOf)
    }

    @Test fun leavingDismissesAFinalPhaseOnly() = test {
        sharing.phase = { PairingPhase.Expired }
        ViewModelStore().apply { put("vm", viewModel()) }.clear()
        assertEquals(listOf("dismissPairing"), sharing.calls)

        sharing.calls.clear()
        sharing.phase = { PairingPhase.Open(1, 1_000L) }
        ViewModelStore().apply { put("vm", viewModel()) }.clear()
        assertTrue(sharing.calls.isEmpty())
    }
}
