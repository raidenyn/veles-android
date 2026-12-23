package me.nagaev.veles.delivery

import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.otp.handlers.OtpMessage
import me.nagaev.veles.otp.handlers.OtpMessageHandler

/**
 * Hands a matched OTP to the phone's own notification first and then to desktop delivery, so
 * desktop delivery can never change what the phone does with it.
 */
class DeliveringOtpMessageHandler(
    private val local: OtpMessageHandler,
    private val desktop: OtpMessageHandler,
    private val log: VelesLog,
) : OtpMessageHandler {
    @Suppress("TooGenericExceptionCaught") // isolation boundary: desktop delivery must not fail the local path
    override fun onOtpMessageReceived(message: OtpMessage) {
        local.onOtpMessageReceived(message)
        try {
            desktop.onOtpMessageReceived(message)
        } catch (e: Exception) {
            // The class name only: an exception message could quote the notification.
            log.d("DesktopDelivery", "offer failed: ${e.javaClass.simpleName}")
        }
    }
}
