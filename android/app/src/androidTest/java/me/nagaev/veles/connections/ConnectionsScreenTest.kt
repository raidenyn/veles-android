package me.nagaev.veles.connections

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import me.nagaev.veles.R
import me.nagaev.veles.common.UiText
import me.nagaev.veles.common.ui.TestTags
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.sharing.PairingPhase
import me.nagaev.veles.sharing.SharingAvailability
import me.nagaev.veles.trust.TrustState
import me.nagaev.veles.trust.TrustStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class ConnectionsScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()
    private val state = mutableStateOf(ConnectionsState(devices = Devices.Loaded(emptyList())))
    private var code: String? = null
    private var blocked = false
    private val fixes = mutableListOf<Fix>()

    private fun show(value: ConnectionsState) {
        state.value = value
        rule.setContent {
            ConnectionsScreen(state.value, code, blocked, actions, { fixes += it }, {})
        }
    }

    private fun running(
        pairing: PairingPhase = PairingPhase.Idle,
        devices: Devices = Devices.Loaded(emptyList()),
    ) = ConnectionsState(
        enabled = true,
        availability = SharingAvailability.Advertising,
        pairing = pairing,
        devices = devices,
    )

    private fun scrollTo(tag: String) = rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).performScrollToNode(hasTestTag(tag))

    private fun scrollToText(text: String) = rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).performScrollToNode(hasText(text))

    private fun absent(text: String) = rule.onNodeWithText(text, substring = true).assertDoesNotExist()

    private fun absentTag(tag: String) = rule.onNodeWithTag(tag).assertDoesNotExist()

    @Test
    fun statusAndSwitchAreIndependent() {
        show(ConnectionsState(enabled = true, availability = SharingAvailability.BluetoothOff, devices = Devices.Loaded(emptyList())))
        rule.onNodeWithTag(TestTags.CONNECTIONS_SWITCH).assertIsOn()
        rule.onNodeWithTag(TestTags.CONNECTIONS_STATUS)
            .assertTextContains("Turned on, but not running.")
            .assertTextContains("Bluetooth is off.")
        rule.onNodeWithTag(TestTags.CONNECTIONS_FIX).assertTextEquals("Turn on Bluetooth").performClick()
        assertEquals(listOf(Fix.ENABLE_BLUETOOTH), fixes)
        rule.onNodeWithTag(TestTags.CONNECTIONS_SWITCH).performClick()
        assertEquals(listOf("setEnabled:false"), actions.calls)
    }

    @Test
    fun fixLabels() {
        show(ConnectionsState(availability = SharingAvailability.PermissionRequired))
        rule.onNodeWithTag(TestTags.CONNECTIONS_FIX).assertTextEquals("Allow nearby devices")
        blocked = true
        state.value = state.value.copy(busy = true)
        rule.onNodeWithTag(TestTags.CONNECTIONS_FIX).assertTextEquals("Open app settings")
        state.value = ConnectionsState(availability = SharingAvailability.Failed)
        rule.onNodeWithTag(TestTags.CONNECTIONS_FIX).assertTextEquals("Start again")
        state.value = ConnectionsState(availability = SharingAvailability.Unsupported)
        absentTag(TestTags.CONNECTIONS_FIX)
    }

    @Test
    fun pairDisabledUntilRunning() {
        show(ConnectionsState())
        scrollTo(TestTags.CONNECTIONS_PAIR)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR).assertIsNotEnabled()
        scrollToText("Turn on sharing first.")
        state.value = running()
        scrollTo(TestTags.CONNECTIONS_PAIR)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR).assertIsEnabled().performClick()
        assertEquals(listOf("pair"), actions.calls)
        state.value = running().copy(trust = TrustStatus.RE_PAIR_REQUIRED)
        scrollTo(TestTags.CONNECTIONS_PAIR)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR).assertIsNotEnabled()
        absent("Turn on sharing first.")
    }

    @Test
    fun codeAndCountdown() {
        code = "042917"
        show(running(PairingPhase.Open(1, 272_000L)))
        scrollTo(TestTags.CONNECTIONS_CODE)
        rule.onNodeWithTag(TestTags.CONNECTIONS_CODE)
            .assertTextEquals("042 917")
            .assertContentDescriptionEquals("0 4 2 9 1 7")
        scrollTo(TestTags.CONNECTIONS_COUNTDOWN)
        rule.onNodeWithTag(TestTags.CONNECTIONS_COUNTDOWN).assertTextEquals("Expires in 4:32")
        state.value = running(PairingPhase.Open(1, 1L))
        rule.onNodeWithTag(TestTags.CONNECTIONS_COUNTDOWN).assertTextEquals("Expires in 0:01")
        scrollTo(TestTags.CONNECTIONS_PAIR_CANCEL)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR_CANCEL).performClick()
        assertEquals(listOf("cancelPairing"), actions.calls)
    }

    @Test
    fun resultTexts() {
        show(running(PairingPhase.Finishing))
        val expected = listOf(
            PairingPhase.Finishing to ("Code accepted. Finishing…" to false),
            PairingPhase.Expired to ("The code expired. Start again for a new one." to true),
            PairingPhase.Failed to (
                "Pairing didn't finish. If the device is already in the list, remove it first. Then start again." to true
                ),
            PairingPhase.Paired("3D9F 07B2 C41A") to (
                "Paired. Check that the other device shows 3D9F 07B2 C41A. If it doesn't, remove it." to true
                ),
        )
        expected.forEach { (phase, result) ->
            val (text, restart) = result
            state.value = running(phase)
            scrollTo(TestTags.CONNECTIONS_PAIR_RESULT)
            rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR_RESULT).assertTextEquals(text)
            absentTag(TestTags.CONNECTIONS_CODE)
            if (restart) {
                scrollTo(TestTags.CONNECTIONS_PAIR)
            } else {
                absentTag(TestTags.CONNECTIONS_PAIR)
            }
        }
    }

    @Test
    fun deviceGroups() {
        show(
            running(
                devices = Devices.Loaded(
                    listOf(
                        peer("aa", "Home PC", connected = true),
                        peer("bb", "", state = TrustState.PENDING),
                        peer("cc", " ", type = 2),
                    ),
                ),
            ),
        )
        listOf("Connected", "Home PC", "Not connected", "Computer", "Setup not finished", "Watch").forEach {
            scrollToText(it)
            rule.onNodeWithText(it).assertIsDisplayed()
        }
        scrollTo(TestTags.CONNECTIONS_DEVICE("aa"))
        rule.onNodeWithTag(TestTags.CONNECTIONS_DEVICE("aa")).performClick()
        assertEquals(listOf("showDetails:aa"), actions.calls)
        state.value = running()
        scrollToText("No paired devices yet.")
    }

    @Test
    fun detailsShowEveryField() {
        val device = peer("aa", "Home PC", connected = true)
        show(running(devices = Devices.Loaded(listOf(device))).copy(detailsOf = "aa"))
        listOf("Type: Computer", "Status: Connected", "Fingerprint: 3D9F 07B2 C41A", "Last connected: Never").forEach {
            rule.onNodeWithText(it).assertIsDisplayed()
        }
        rule.onNodeWithText("Paired: ", substring = true).assertExists()
        rule.onNodeWithTag(TestTags.CONNECTIONS_REMOVE).performClick()
        assertEquals(listOf("askRemove:aa"), actions.calls)
    }

    @Test
    fun removalDialogNamesTheDevice() {
        val connected = peer("aa", "Home PC", connected = true)
        show(running(devices = Devices.Loaded(listOf(connected))).copy(confirm = Confirm.Remove(connected)))
        rule.onNodeWithText("Remove Home PC?").assertIsDisplayed()
        rule.onNodeWithText("3D9F 07B2 C41A", substring = true).assertIsDisplayed()
        rule.onNodeWithText("10 seconds", substring = true).assertIsDisplayed()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CONFIRM).performClick()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CONFIRM_CANCEL).performClick()
        assertEquals(listOf("confirm", "cancelConfirm"), actions.calls)

        val away = peer("bb", "Work PC")
        state.value = running().copy(confirm = Confirm.Remove(away))
        rule.onNodeWithText("Remove Work PC?").assertIsDisplayed()
        absent("10 seconds")
    }

    @Test
    fun unreadableTrust() {
        show(running(devices = Devices.Unavailable))
        scrollToText("Paired devices can't be read")
        scrollTo(TestTags.CONNECTIONS_RESET)
        rule.onNodeWithTag(TestTags.CONNECTIONS_RESET).performClick()
        assertEquals(listOf("askReset"), actions.calls)
        absent("No paired devices yet.")

        state.value = running(devices = Devices.Loaded(listOf(peer("aa")))).copy(trust = TrustStatus.RE_PAIR_REQUIRED)
        scrollTo(TestTags.CONNECTIONS_RESET)
        scrollTo(TestTags.CONNECTIONS_DEVICE("aa"))

        state.value = running()
        absentTag(TestTags.CONNECTIONS_RESET)
    }

    @Test
    fun policies() {
        show(running().copy(policy = DeliveryPolicy.DISPLAY_ON))
        DeliveryPolicy.entries.forEach {
            scrollTo(TestTags.CONNECTIONS_POLICY(it))
            val node = rule.onNodeWithTag(TestTags.CONNECTIONS_POLICY(it))
            if (it == DeliveryPolicy.DISPLAY_ON) node.assertIsSelected() else node.assertIsNotSelected()
        }
        scrollTo(TestTags.CONNECTIONS_POLICY(DeliveryPolicy.ALWAYS))
        rule.onNodeWithTag(TestTags.CONNECTIONS_POLICY(DeliveryPolicy.ALWAYS)).performClick()
        assertEquals(listOf("selectPolicy:ALWAYS"), actions.calls)
    }

    private fun assertNoOverflow(text: String) {
        val results = mutableListOf<TextLayoutResult>()
        rule.onNode(hasText(text), useUnmergedTree = true)
            .fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(results)
        // Not hasVisualOverflow: the result rebuilt for semantics reports a width overflow for any Text narrower than its constraint.
        val layout = results.single()
        val last = layout.lineCount - 1
        assertFalse("$text is too tall", layout.didOverflowHeight)
        assertEquals("$text is truncated", text.length, layout.getLineEnd(last))
        (0..last).forEach {
            assertFalse("$text is ellipsized", layout.isLineEllipsized(it))
            assertTrue("$text is too wide", layout.getLineRight(it) - layout.getLineLeft(it) <= layout.size.width + 1f)
        }
    }

    @Test
    fun smallScreenLargeFont() {
        val devices = Devices.Loaded(listOf(peer("aa", connected = true), peer("bb")))
        state.value = ConnectionsState(enabled = true, availability = SharingAvailability.BluetoothOff, devices = devices)
        rule.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, 2f)) {
                Box(Modifier.size(320.dp, 480.dp)) {
                    ConnectionsScreen(state.value, "042917", false, actions, {}, {})
                }
            }
        }
        fun reachable(tag: String) {
            scrollTo(tag)
            rule.onNodeWithTag(tag).assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        }
        rule.onNodeWithTag(TestTags.CONNECTIONS_BACK).assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        reachable(TestTags.CONNECTIONS_SWITCH)
        reachable(TestTags.CONNECTIONS_FIX)
        assertNoOverflow("Turn on Bluetooth")
        reachable(TestTags.CONNECTIONS_PAIR)
        reachable(TestTags.CONNECTIONS_DEVICE("aa"))
        reachable(TestTags.CONNECTIONS_DEVICE("bb"))
        DeliveryPolicy.entries.forEach { reachable(TestTags.CONNECTIONS_POLICY(it)) }
        state.value = running().copy(deviceRefused = true)
        scrollTo(TestTags.CONNECTIONS_REFUSED)
        assertNoOverflow(
            "8 devices are connected, the most that Veles supports. Another device was refused. Disconnect one to connect it.",
        )
        state.value = running(PairingPhase.Open(1, 272_000L))
        reachable(TestTags.CONNECTIONS_PAIR_CANCEL)
        scrollTo(TestTags.CONNECTIONS_COUNTDOWN)
        assertNoOverflow("Expires in 4:32")
        state.value = running(devices = Devices.Unavailable)
        reachable(TestTags.CONNECTIONS_RESET)
    }

    @Test
    fun noticeStaysVisibleAfterScrolling() {
        state.value = running(devices = Devices.Loaded(listOf(peer("aa"), peer("bb"), peer("cc"))))
        rule.setContent {
            Box(Modifier.size(320.dp, 480.dp)) { ConnectionsScreen(state.value, null, false, actions, {}, {}) }
        }
        scrollTo(TestTags.CONNECTIONS_POLICY(DeliveryPolicy.ALWAYS))
        state.value = state.value.copy(notice = UiText.Res(R.string.connections_removed_here))
        rule.onNodeWithTag(TestTags.CONNECTIONS_NOTICE).assertIsDisplayed()
    }

    @Test
    fun aRefusedDeviceIsExplainedPolitely() {
        show(running().copy(deviceRefused = true))
        scrollTo(TestTags.CONNECTIONS_REFUSED)
        rule.onNodeWithTag(TestTags.CONNECTIONS_REFUSED)
            .assertTextEquals(
                "8 devices are connected, the most that Veles supports. Another device was refused. Disconnect one to connect it.",
            )
            .assert(polite)
        state.value = running()
        absentTag(TestTags.CONNECTIONS_REFUSED)
    }

    @Test
    fun removalInProgressIsVisible() {
        show(running().copy(busy = true))
        rule.onNodeWithText("Removing…").assertIsDisplayed()
    }

    @Test
    fun listEndsAboveTheNavigationBar() {
        var host: View? = null
        rule.setContent {
            host = LocalView.current
            ConnectionsScreen(running(), null, false, actions, {}, {})
        }
        val bar = 120
        rule.runOnUiThread {
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, bar))
                .build()
            ViewCompat.dispatchApplyWindowInsets(host!!, insets)
        }
        rule.waitForIdle()
        val screen = rule.onRoot().fetchSemanticsNode().boundsInRoot.bottom
        val list = rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).fetchSemanticsNode().boundsInRoot.bottom
        assertTrue("list ends at $list of $screen", list <= screen - bar)
    }

    private val polite = SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite)

    @Test
    fun semantics() {
        show(running(PairingPhase.Open(1, 1_000L)))
        listOf("Connections", "Pair a device", "When codes may be sent").forEach {
            if (it != "Connections") scrollToText(it)
            rule.onNodeWithText(it).assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading))
        }
        scrollTo(TestTags.CONNECTIONS_STATUS)
        rule.onNodeWithTag(TestTags.CONNECTIONS_STATUS).assert(polite)
        scrollTo(TestTags.CONNECTIONS_COUNTDOWN)
        rule.onNodeWithTag(TestTags.CONNECTIONS_COUNTDOWN)
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.LiveRegion))
        state.value = running(PairingPhase.Expired)
        scrollTo(TestTags.CONNECTIONS_PAIR_RESULT)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR_RESULT).assert(polite)
    }
}
