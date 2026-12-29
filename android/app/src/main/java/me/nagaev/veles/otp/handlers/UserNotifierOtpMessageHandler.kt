package me.nagaev.veles.otp.handlers

import android.annotation.SuppressLint
import android.content.Context
import androidx.core.app.NotificationManagerCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.common.di.ApplicationScope
import me.nagaev.veles.otp.OtpClipboard
import me.nagaev.veles.settings.SettingsRepository
import javax.inject.Inject

class UserNotifierOtpMessageHandler @Inject constructor(
    @ApplicationContext private val context: Context,
    private val settingsRepository: SettingsRepository,
    private val otpClipboard: OtpClipboard,
    @ApplicationScope private val applicationScope: CoroutineScope,
    private val logger: VelesLog,
) : OtpMessageHandler {

    override fun onOtpMessageReceived(message: OtpMessage) {
        applicationScope.launch {
            postNotification(message, copyIfEnabled(message.otp.value))
        }
    }

    /** A failed settings read or clipboard write must not keep the code from the user. */
    @Suppress("TooGenericExceptionCaught")
    private suspend fun copyIfEnabled(code: String): Boolean = try {
        settingsRepository.isAutoCopyEnabled() && otpClipboard.copy(code)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        logger.d(TAG, "Auto-copy failed: ${e.javaClass.simpleName}")
        false
    }

    @SuppressLint("MissingPermission")
    private fun postNotification(message: OtpMessage, copied: Boolean) {
        val notificationId = message.codeHash()

        with(NotificationManagerCompat.from(context)) {
            if (!areNotificationsEnabled()) return

            val notification =
                OtpNotificationBuilder(context).build(
                    notificationId = notificationId,
                    merchant = message.merchant,
                    otp = message.otp.value,
                    amountText = message.pay.amount.toPlainString(),
                    currencyCode = message.pay.currencyCode,
                    copied = copied,
                    sourceVisibility = message.visibility,
                )
            notify(notificationId, notification)
        }
    }

    private companion object {
        const val TAG = "UserNotifier"
    }
}
