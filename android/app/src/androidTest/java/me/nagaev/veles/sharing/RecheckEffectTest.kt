package me.nagaev.veles.sharing

import android.bluetooth.BluetoothAdapter
import android.content.BroadcastReceiver
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.IntentFilter
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The adapter broadcast is protected, so the app cannot send it: the effect gets a context that keeps
 * what it registers, and the test delivers the broadcast to the kept receiver itself.
 */
@RunWith(AndroidJUnit4::class)
class RecheckEffectTest {
    @get:Rule val composeRule = createAndroidComposeRule<ComponentActivity>()

    private class RecordingContext(base: Context) : ContextWrapper(base) {
        var receiver: BroadcastReceiver? = null
        var filter: IntentFilter? = null
        var flags: Int? = null
        var unregistered: BroadcastReceiver? = null

        override fun registerReceiver(receiver: BroadcastReceiver?, filter: IntentFilter?, flags: Int): Intent? {
            this.receiver = receiver
            this.filter = filter
            this.flags = flags
            return null
        }

        override fun unregisterReceiver(receiver: BroadcastReceiver?) {
            unregistered = receiver
        }
    }

    private var checks = 0
    private lateinit var context: RecordingContext

    private fun show() {
        composeRule.setContent {
            val base = LocalContext.current
            context = remember { RecordingContext(base) }
            CompositionLocalProvider(LocalContext provides context) {
                RecheckEffect { checks++ }
            }
        }
        composeRule.waitForIdle()
    }

    private fun moveTo(state: Lifecycle.State) {
        composeRule.activityRule.scenario.moveToState(state)
        composeRule.waitForIdle()
    }

    @Test fun checksWhenTheScreenComesToTheFront() {
        show()
        assertEquals(1, checks)
        moveTo(Lifecycle.State.STARTED)
        moveTo(Lifecycle.State.RESUMED)
        assertEquals(2, checks)
    }

    @Test fun checksWhenTheAdapterChanges() {
        show()
        assertEquals(1, checks)
        composeRule.runOnUiThread {
            requireNotNull(context.receiver).onReceive(context, Intent(BluetoothAdapter.ACTION_STATE_CHANGED))
        }
        assertEquals(2, checks)
        val filter = requireNotNull(context.filter)
        assertEquals(listOf(BluetoothAdapter.ACTION_STATE_CHANGED), filter.actionsIterator().asSequence().toList())
        assertEquals(Context.RECEIVER_NOT_EXPORTED, context.flags)
    }

    @Test fun stopsListeningWhenTheScreenLeaves() {
        show()
        val registered = requireNotNull(context.receiver)
        moveTo(Lifecycle.State.STARTED)
        assertSame(registered, context.unregistered)
    }
}
