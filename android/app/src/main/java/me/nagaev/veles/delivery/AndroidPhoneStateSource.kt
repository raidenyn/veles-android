package me.nagaev.veles.delivery

import android.app.KeyguardManager
import android.content.Context
import android.os.PowerManager
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject

/** Reads the display and lock state at the moment of the call. */
class AndroidPhoneStateSource @Inject constructor(
    @ApplicationContext private val context: Context,
) : PhoneStateSource {
    @Suppress("TooGenericExceptionCaught") // A failed reading must block delivery, never crash.
    override fun current(): PhoneState = try {
        val power = context.getSystemService(PowerManager::class.java)
        val keyguard = context.getSystemService(KeyguardManager::class.java)
        PhoneState(
            interactive = power.isInteractive,
            unlocked = !keyguard.isKeyguardLocked && !keyguard.isDeviceLocked,
        )
    } catch (_: RuntimeException) {
        PhoneState(interactive = false, unlocked = false)
    }
}
