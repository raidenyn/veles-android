package me.nagaev.veles.sharing

import android.Manifest
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.nagaev.veles.trust.TrustStatus

internal enum class SharingAvailability {
    Disabled,
    Starting,
    Advertising,
    Unsupported,
    PermissionRequired,
    BluetoothOff,
    Failed,
}

internal object SharingState {
    private val mutable = MutableStateFlow(SharingAvailability.Disabled)
    val availability = mutable.asStateFlow()
    private val enabledMutable = MutableStateFlow(false)
    val enabled = enabledMutable.asStateFlow()

    /** The coordinator's status sink (OTP-11 design D6): one value, never a second message. */
    private val trustStatusMutable = MutableStateFlow(TrustStatus.OK)
    val trustStatus = trustStatusMutable.asStateFlow()

    /** Keeps the preference, the flow and the listener in one order. */
    private val enabledLock = Any()
    private var enabledListener: (Boolean) -> Unit = {}

    /** Reports the stored value to [listener] now and every later one; a later call replaces it. */
    fun bind(context: Context, listener: (Boolean) -> Unit) {
        synchronized(enabledLock) {
            enabledListener = listener
            load(context)
        }
    }

    fun load(context: Context) {
        synchronized(enabledLock) { publish(preferences(context).getBoolean("enabled", false)) }
    }

    fun setEnabled(context: Context, value: Boolean) {
        synchronized(enabledLock) {
            preferences(context).edit().putBoolean("enabled", value).apply()
            publish(value)
        }
    }

    private fun preferences(context: Context) = context.getSharedPreferences("sharing", Context.MODE_PRIVATE)

    private fun publish(value: Boolean) {
        enabledMutable.value = value
        enabledListener(value)
    }
    fun update(value: SharingAvailability) {
        mutable.value = value
    }
    fun updateTrustStatus(value: TrustStatus) {
        trustStatusMutable.value = value
    }

    fun prerequisite(context: Context): SharingAvailability? {
        if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
            return SharingAvailability.Unsupported
        }
        if (listOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE).any {
                ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED
            }
        ) {
            return SharingAvailability.PermissionRequired
        }
        val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter
            ?: return SharingAvailability.Unsupported
        return try {
            when {
                !adapter.isEnabled -> SharingAvailability.BluetoothOff
                else -> null
            }
        } catch (_: SecurityException) {
            SharingAvailability.PermissionRequired
        }
    }
}
