package me.nagaev.veles.otp

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import io.mockk.every
import io.mockk.mockk
import me.nagaev.veles.otp.handlers.OtpNotificationBuilder
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class OtpNotificationGateTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val gate = OtpNotificationGate(context)

    private fun channel(importance: Int) = manager.createNotificationChannel(
        NotificationChannel(OtpNotificationBuilder.CHANNEL_ID, "OTP", importance),
    )

    @Test
    fun closedWhenNotificationsAreOff() {
        shadowOf(manager).setNotificationsEnabled(false)

        assertFalse(gate.canPost())
    }

    @Test
    fun closedWhenTheChannelIsBlocked() {
        channel(NotificationManager.IMPORTANCE_NONE)

        assertFalse(gate.canPost())
    }

    @Test
    fun openWhenTheChannelDoesNotExistYet() = assertTrue(gate.canPost())

    @Test
    fun openWhenNotificationsAndTheChannelAreAllowed() {
        channel(NotificationManager.IMPORTANCE_HIGH)

        assertTrue(gate.canPost())
    }

    @Test
    fun closedWhenTheStateCannotBeRead() {
        val broken = mockk<Context>()
        every { broken.getSystemService(any<String>()) } throws SecurityException("denied")

        assertFalse(OtpNotificationGate(broken).canPost())
    }
}
