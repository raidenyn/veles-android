package me.nagaev.veles.connections

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.sharing.DesktopSharing
import me.nagaev.veles.sharing.PairingPhase
import me.nagaev.veles.sharing.RemoveOutcome
import me.nagaev.veles.sharing.SharingAvailability
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

private class RouteSharing : DesktopSharing {
    override val enabled = MutableStateFlow(true)
    override val availability = MutableStateFlow(SharingAvailability.Advertising)
    override val trustStatus = MutableStateFlow(TrustStatus.OK)
    override val deviceRefused = MutableStateFlow(false)
    override val changes = MutableStateFlow(0L)
    var phase: PairingPhase = PairingPhase.Idle
    var rechecks = 0

    fun show(value: PairingPhase) {
        phase = value
        changes.value += 1
    }

    override fun start() = Unit
    override fun stop() = Unit
    override fun recheck() {
        rechecks += 1
    }
    override fun pairing() = phase
    override fun pairingCode() = "042917"
    override fun startPairing() = false
    override fun cancelPairing() = Unit
    override fun dismissPairing() = Unit
    override suspend fun devices(): List<PeerSummary> = emptyList()
    override suspend fun remove(peerId: String) = RemoveOutcome.FAILED
    override suspend fun reset() = false
}

class ConnectionsRouteTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val sharing = RouteSharing()
    private val settings = mockk<SettingsRepository> {
        every { deliveryPolicy } returns MutableStateFlow(DeliveryPolicy.UNLOCKED_ONLY)
    }
    private val shown = mutableStateOf(true)

    private fun show() {
        val viewModel = ConnectionsViewModel(sharing, settings)
        rule.setContent { if (shown.value) ConnectionsRoute(onBack = {}, viewModel = viewModel) }
        rule.waitForIdle()
    }

    private val secure: Boolean
        get() = rule.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0

    @Test
    fun secureOnlyWhileCodeIsShown() {
        show()
        assertFalse(secure)
        rule.runOnUiThread { sharing.show(PairingPhase.Open(1, 300_000L)) }
        rule.waitForIdle()
        assertTrue(secure)
        rule.runOnUiThread { sharing.show(PairingPhase.Expired) }
        rule.waitForIdle()
        assertFalse(secure)
        rule.runOnUiThread { sharing.show(PairingPhase.Open(2, 300_000L)) }
        rule.waitForIdle()
        assertTrue(secure)
        shown.value = false
        rule.waitForIdle()
        assertFalse(secure)
    }

    @Test
    fun recheckRunsOnResume() {
        show()
        val before = sharing.rechecks
        rule.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        rule.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        rule.waitForIdle()
        assertEquals(before + 1, sharing.rechecks)
    }
}
