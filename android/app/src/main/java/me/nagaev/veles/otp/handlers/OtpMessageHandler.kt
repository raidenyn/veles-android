package me.nagaev.veles.otp.handlers

import android.app.Notification
import java.math.BigDecimal
import java.util.Objects

interface OtpMessageHandler {
    fun onOtpMessageReceived(message: OtpMessage)
}

data class OtpMessage(
    val otp: Otp,
    val pay: Money,
    val merchant: String,
    /** The visibility of the source notification; not part of what the code is. */
    val visibility: Int = Notification.VISIBILITY_PRIVATE,
) {
    /** True for the same code, amount and merchant, however openly the source showed them. */
    fun sameCode(other: OtpMessage): Boolean = otp == other.otp && pay == other.pay && merchant == other.merchant

    /** Equal for messages that are [sameCode], so that one replaces the other's notification. */
    fun codeHash(): Int = Objects.hash(otp, pay, merchant)
}

data class Otp(
    val value: String,
    val id: String,
)

data class Money(
    val amount: BigDecimal,
    val currencyCode: String,
)
