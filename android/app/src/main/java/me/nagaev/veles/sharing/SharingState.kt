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

    private val deviceRefusedMutable = MutableStateFlow(false)
    val deviceRefused = deviceRefusedMutable.asStateFlow()

    /** A value, not a function: the GATT server takes it as its sink. */
    val updateDeviceRefused: (Boolean) -> Unit = { deviceRefusedMutable.value = it }

    /** The coordinator's status sink (OTP-11 design D6): one value, never a second message. */
    private val trustStatusMutable = MutableStateFlow(TrustStatus.OK)
    val trustStatus = trustStatusMutable.asStateFlow()

    /**
     * Where the sharing code writes a log line. The app class gives it the app's logger, which the
     * transport may not reference itself.
     */
    @Volatile var log: (String) -> Unit = {}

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
    private val trustLock = Any()

    /** Grows with each reported trust failure, so an older successful read cannot clear a newer one. */
    var trustFailures = 0L
        private set

    fun updateTrustStatus(value: TrustStatus) = synchronized(trustLock) {
        if (value == TrustStatus.RE_PAIR_REQUIRED) trustFailures += 1
        trustStatusMutable.value = value
    }

    /** A read that succeeded clears the status, unless a failure was reported after it began. */
    fun trustWasRead(failuresBefore: Long) = synchronized(trustLock) {
        if (trustFailures == failuresBefore) trustStatusMutable.value = TrustStatus.OK
    }

    /**
     * Checks a blocked state again, for a screen that returns to the front. It never starts sharing
     * and never touches the preference. [SharingAvailability.Unsupported] and
     * [SharingAvailability.Failed] came from a real attempt and stay when no prerequisite fails.
     */
    fun recheck(context: Context) {
        val current = mutable.value
        if (current == SharingAvailability.Starting || current == SharingAvailability.Advertising) return
        val failing = prerequisite(context)
        val blocked = current in listOf(
            SharingAvailability.PermissionRequired,
            SharingAvailability.BluetoothOff,
            SharingAvailability.Unsupported,
        )
        if (failing != null) {
            if (enabledMutable.value || blocked) mutable.value = failing
        } else if (current == SharingAvailability.PermissionRequired || current == SharingAvailability.BluetoothOff) {
            mutable.value = SharingAvailability.Disabled
        }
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
