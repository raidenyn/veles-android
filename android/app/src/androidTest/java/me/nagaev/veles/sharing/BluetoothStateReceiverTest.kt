package me.nagaev.veles.sharing

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.ParcelFileDescriptor
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The sharing service registers its adapter-state receiver as not exported; this proves the system still reaches it. */
@RunWith(AndroidJUnit4::class)
class BluetoothStateReceiverTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun shell(command: String): String = ParcelFileDescriptor.AutoCloseInputStream(
        instrumentation.uiAutomation.executeShellCommand(command),
    ).bufferedReader().use { it.readText() }

    @Test fun nonExportedReceiverGetsTheStateBroadcast() {
        val context = instrumentation.targetContext
        val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter
        assumeTrue("Needs a Bluetooth adapter", adapter != null)
        assumeTrue(
            "Needs the nearby-devices grant",
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED,
        )
        val wasEnabled = adapter!!.isEnabled
        val latch = CountDownLatch(1)
        // The final state: the service tears down on it, not on the turning states before it.
        val expected = if (wasEnabled) BluetoothAdapter.STATE_OFF else BluetoothAdapter.STATE_ON
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                if (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR) == expected) latch.countDown()
            }
        }
        context.registerReceiver(receiver, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), Context.RECEIVER_NOT_EXPORTED)
        try {
            val output = shell("cmd bluetooth_manager ${if (wasEnabled) "disable" else "enable"}")
            assumeTrue("The shell cannot toggle Bluetooth here: $output", output.contains("Success"))
            assertTrue("No state broadcast reached the non-exported receiver", latch.await(15, TimeUnit.SECONDS))
        } finally {
            context.unregisterReceiver(receiver)
            shell("cmd bluetooth_manager ${if (wasEnabled) "enable" else "disable"}")
            shell("cmd bluetooth_manager wait-for-state:${if (wasEnabled) "STATE_ON" else "STATE_OFF"}")
        }
    }
}
