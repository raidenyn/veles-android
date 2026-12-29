package me.nagaev.veles.connections

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import me.nagaev.veles.common.ui.TestTags
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.pairing.PairingWindow
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.sharing.AndroidDesktopSharing
import me.nagaev.veles.sharing.PairingControl
import me.nagaev.veles.sharing.PeerSessions
import me.nagaev.veles.sharing.RemovalResult
import me.nagaev.veles.sharing.SharingAvailability
import me.nagaev.veles.sharing.SharingRuntime
import me.nagaev.veles.sharing.SharingState
import me.nagaev.veles.trust.ActivationVerifier
import me.nagaev.veles.trust.IdentityKeyStore
import me.nagaev.veles.trust.PeerRevocationCoordinator
import me.nagaev.veles.trust.PendingPeer
import me.nagaev.veles.trust.TrustEncoding
import me.nagaev.veles.trust.TrustRepository
import me.nagaev.veles.trust.TrustSnapshot
import me.nagaev.veles.trust.TrustStatus
import me.nagaev.veles.trust.TrustStorage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec

private fun newPublicKey(): String = TrustEncoding.publicKey(
    KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair().public,
)

private class FailingStorage : TrustStorage {
    private var value: TrustSnapshot? = null
    var broken = false

    override suspend fun <T> transaction(block: (TrustSnapshot?) -> Pair<TrustSnapshot, T>): T {
        check(!broken) { "storage is broken" }
        val (next, result) = block(value)
        value = next
        return result
    }

    override suspend fun reset() {
        value = null
        broken = false
    }
}

private class MemoryKeyStore : IdentityKeyStore {
    private var key: String? = null

    override fun publicKey() = key
    override fun generate() = newPublicKey().also { key = it }
    override fun sign(message: ByteArray): ByteArray = error("not used")
    override fun delete() {
        key = null
    }
}

private class RecordingSessions : PeerSessions {
    val closed = mutableListOf<String>()

    override fun hasOpenSession(peerId: String) = false
    override suspend fun closePeer(peerIdHex: String) {
        closed += peerIdHex
    }
    override suspend fun closeAll() = Unit
    override suspend fun requestRemoval(peerIdHex: String) = RemovalResult.KEPT_NOT_CONNECTED
    override fun beginReset() = Unit
    override fun endReset(completed: Boolean?) = Unit
}

/** The screen over the real facade, pairing window, coordinator and repository; only storage and keys are in memory. */
class ConnectionsPairingRemovalTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    @Volatile private var now = 0L
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val storage = FailingStorage()
    private val repository = TrustRepository(
        storage,
        MemoryKeyStore(),
        { now },
        { "boot" },
        { 1_000L },
        ActivationVerifier { _, _, _ -> true },
    )
    private val sessions = RecordingSessions()
    private val window = PairingWindow({ now })
    private val coordinator = PeerRevocationCoordinator(repository, sessions, scope, SharingState::updateTrustStatus)
    private val settings = mockk<SettingsRepository> {
        every { deliveryPolicy } returns MutableStateFlow(DeliveryPolicy.UNLOCKED_ONLY)
    }

    @Before
    fun attach() {
        SharingState.updateTrustStatus(TrustStatus.OK)
        SharingRuntime.attach(SharingRuntime.Live(coordinator, PairingControl(window, { now }) {}) { scope.launch {} })
    }

    @After
    fun restore() {
        SharingRuntime.detach()
        SharingState.update(SharingAvailability.Disabled)
        SharingState.updateTrustStatus(TrustStatus.OK)
        scope.cancel()
    }

    private fun show() {
        val sharing = AndroidDesktopSharing(rule.activity.applicationContext, scope)
        // After the facade loaded the persisted state.
        SharingState.update(SharingAvailability.Advertising)
        val viewModel = ConnectionsViewModel(sharing, settings)
        rule.setContent { ConnectionsRoute(onBack = {}, viewModel = viewModel) }
    }

    private fun addDevice(id: String, label: String) = runBlocking {
        repository.addPending(PendingPeer(id.repeat(16), newPublicKey(), label, 1, "03".repeat(32)))
    }

    private fun storedIds() = runBlocking { repository.peers().map { it.installationId } }

    private fun scrollTo(tag: String) = rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).performScrollToNode(hasTestTag(tag))

    /** Waits until the list holds an item with the text, which may be composed only after a scroll. */
    private fun waitForText(text: String) = rule.waitUntil(5_000) {
        runCatching { rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).performScrollToNode(hasText(text)) }.isSuccess
    }

    private fun click(tag: String) {
        scrollTo(tag)
        rule.onNodeWithTag(tag).performClick()
    }

    private fun shownCode(): String {
        scrollTo(TestTags.CONNECTIONS_CODE)
        val node = rule.onNodeWithTag(TestTags.CONNECTIONS_CODE).fetchSemanticsNode()
        return node.config[SemanticsProperties.Text].single().text.replace(" ", "")
    }

    @Test
    fun codeOnScreenIsTheWindowsCode() {
        show()
        click(TestTags.CONNECTIONS_PAIR)
        assertEquals(String(window.codeBytes(), Charsets.US_ASCII), shownCode())

        now += 300_000L
        waitForText("The code expired. Start again for a new one.")
        rule.onNodeWithTag(TestTags.CONNECTIONS_CODE).assertDoesNotExist()
        assertThrows(IllegalStateException::class.java) { window.codeBytes() }
    }

    @Test
    fun cancelClosesTheWindow() {
        show()
        click(TestTags.CONNECTIONS_PAIR)
        click(TestTags.CONNECTIONS_PAIR_CANCEL)
        rule.waitForIdle()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CODE).assertDoesNotExist()
        assertThrows(IllegalStateException::class.java) { window.codeBytes() }
        scrollTo(TestTags.CONNECTIONS_PAIR)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR).assertIsEnabled()
    }

    @Test
    fun removingOneOfTwoSameNamedDevices() {
        addDevice("0a", "Home PC")
        addDevice("0b", "Home PC")
        val kept = "0a".repeat(16)
        val removed = "0b".repeat(16)
        show()
        waitForText("Home PC")
        click(TestTags.CONNECTIONS_DEVICE(removed))
        rule.onNodeWithTag(TestTags.CONNECTIONS_REMOVE).performClick()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CONFIRM).performClick()

        rule.waitUntil(5_000) { rule.onAllNodesWithText("Home PC").fetchSemanticsNodes().size == 1 }
        assertEquals(listOf(kept), storedIds())
        assertEquals(setOf(removed), sessions.closed.toSet())
        scrollTo(TestTags.CONNECTIONS_DEVICE(kept))
        rule.onNodeWithTag(TestTags.CONNECTIONS_DEVICE(removed)).assertDoesNotExist()
    }

    @Test
    fun resetRestoresPairing() {
        addDevice("0a", "Home PC")
        storage.broken = true
        show()
        waitForText("Paired devices can't be read")
        scrollTo(TestTags.CONNECTIONS_PAIR)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR).assertIsNotEnabled()

        click(TestTags.CONNECTIONS_RESET)
        rule.waitForIdle()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CONFIRM).performClick()
        waitForText("No paired devices yet.")
        rule.onNodeWithTag(TestTags.CONNECTIONS_RESET).assertDoesNotExist()
        scrollTo(TestTags.CONNECTIONS_PAIR)
        rule.onNodeWithTag(TestTags.CONNECTIONS_PAIR).assertIsEnabled()
        assertEquals(emptyList<String>(), storedIds())
    }

    @Test
    fun readableAgainNeedsNoReset() {
        addDevice("0a", "Home PC")
        storage.broken = true
        show()
        waitForText("Paired devices can't be read")

        storage.broken = false
        rule.runOnUiThread { SharingRuntime.changed() }
        waitForText("Home PC")
        rule.onNodeWithTag(TestTags.CONNECTIONS_RESET).assertDoesNotExist()
        assertEquals(TrustStatus.OK, SharingState.trustStatus.value)
    }
}
