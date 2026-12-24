package me.nagaev.veles.permissions

import android.content.Intent
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ActivityScenario
import androidx.test.espresso.Espresso
import androidx.test.platform.app.InstrumentationRegistry
import me.nagaev.veles.common.ui.TestTags
import me.nagaev.veles.delivery.DeliveryPolicy
import org.junit.After
import org.junit.Rule
import org.junit.Test

class OpenConnectionsTest {
    @get:Rule
    val rule = createEmptyComposeRule()

    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private var scenario: ActivityScenario<PermissionsActivity>? = null

    @After
    fun close() {
        scenario?.close()
    }

    private fun intent() = Intent(context, PermissionsActivity::class.java)

    private fun openIntent() = intent().setAction(PermissionsActivity.ACTION_OPEN_CONNECTIONS)

    private fun launch(intent: Intent = intent()) {
        scenario = ActivityScenario.launch(intent)
        rule.waitForIdle()
    }

    private fun sendToRunning() {
        scenario!!.onActivity { it.startActivity(openIntent().addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)) }
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        rule.waitForIdle()
    }

    private fun back() {
        Espresso.pressBack()
        rule.waitForIdle()
    }

    private fun assertConnections() {
        rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).assertExists()
        rule.onNodeWithTag(TestTags.BOTTOM_NAV_BAR).assertDoesNotExist()
    }

    private fun assertHome() {
        rule.onNodeWithTag(TestTags.NOTIFICATION_LISTENER_STATUS).assertExists()
        rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).assertDoesNotExist()
    }

    @Test
    fun cardOpensConnectionsAndBackReturns() {
        launch()
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag(TestTags.SHARING_CARD))
        rule.onNodeWithTag(TestTags.SHARING_CARD).performClick()
        assertConnections()
        back()
        rule.onNodeWithTag(TestTags.SHARING_CARD).assertExists()
        rule.onNodeWithTag(TestTags.BOTTOM_NAV_BAR).assertExists()
    }

    @Test
    fun intentOpensConnections() {
        launch(openIntent())
        assertConnections()
    }

    @Test
    fun newIntentOpensItOnce() {
        launch()
        sendToRunning()
        sendToRunning()
        assertConnections()
        back()
        assertHome()
    }

    @Test
    fun recreateDoesNotReopen() {
        launch(openIntent())
        back()
        assertHome()
        scenario!!.recreate()
        rule.waitForIdle()
        assertHome()
    }

    @Test
    fun historyIntentIsIgnored() {
        launch(openIntent().addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
        assertHome()
    }

    @Test
    fun intentOnConnectionsKeepsTheScreen() {
        launch(openIntent())
        val always = TestTags.CONNECTIONS_POLICY(DeliveryPolicy.ALWAYS)
        rule.onNodeWithTag(TestTags.CONNECTIONS_SCREEN).performScrollToNode(hasTestTag(always))
        rule.onNodeWithTag(always).performClick()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CONFIRM).assertExists()
        sendToRunning()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CONFIRM).assertExists()
        rule.onNodeWithTag(TestTags.CONNECTIONS_CONFIRM_CANCEL).performClick()
        assertConnections()
    }
}
