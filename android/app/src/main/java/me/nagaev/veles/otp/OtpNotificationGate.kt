package me.nagaev.veles.otp

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationManagerCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import me.nagaev.veles.otp.handlers.OtpNotificationBuilder
import javax.inject.Inject

/** Whether Veles can show its code, which is what allows it to remove the source notification. */
class OtpNotificationGate @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    /** False also when the state cannot be read: the source then stays. */
    @Suppress("TooGenericExceptionCaught", "SwallowedException")
    fun canPost(): Boolean = try {
        val manager = NotificationManagerCompat.from(context)
        val channel = manager.getNotificationChannel(OtpNotificationBuilder.CHANNEL_ID)
        manager.areNotificationsEnabled() && channel?.importance != NotificationManager.IMPORTANCE_NONE
    } catch (e: Exception) {
        false
    }
}
