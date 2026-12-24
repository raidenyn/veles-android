package me.nagaev.veles.sharing

import android.bluetooth.BluetoothAdapter
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect

/** Runs [onRecheck] each time the screen returns to the front and when the Bluetooth adapter changes. */
@Composable
internal fun RecheckEffect(onRecheck: () -> Unit) {
    val context = LocalContext.current
    val current by rememberUpdatedState(onRecheck)
    LifecycleResumeEffect(context) {
        current()
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = current()
        }
        context.registerReceiver(receiver, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), Context.RECEIVER_NOT_EXPORTED)
        onPauseOrDispose { context.unregisterReceiver(receiver) }
    }
}
