package me.nagaev.veles.delivery

import me.nagaev.veles.otp.handlers.OtpMessage
import java.math.BigDecimal
import java.nio.CharBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction

internal const val MAX_CODE_BYTES = 16
internal const val MAX_MERCHANT_BYTES = 64
private const val CURRENCY_LENGTH = 3
internal const val MAX_AMOUNT_SCALE = 8

/** The longest decimal text of an unsigned 64-bit magnitude. */
private const val MAX_MAGNITUDE_DIGITS = 20L
private const val MAGNITUDE_BITS = 64
private const val LAST_CONTROL = '\u001F'
private const val DELETE = '\u007F'

/**
 * The content of one desktop OTP event, in the frozen protocol's bounds (OTP2-REC-030). The text
 * form is redacted, so an accidental log or exception message shows no OTP, merchant or amount.
 */
data class OtpEventContent(
    val code: String,
    val merchant: String,
    val amountMagnitude: ULong,
    val amountScale: Int,
    val currency: String,
) {
    override fun toString(): String = "OtpEventContent(redacted)"

    companion object {
        /** Null when any field is outside the bounds; a field is never shortened or rounded. */
        fun from(message: OtpMessage): OtpEventContent? {
            val code = message.otp.value
            val merchant = message.merchant
            val currency = message.pay.currencyCode
            val (magnitude, scale) = amount(message.pay.amount) ?: return null
            val textsFit = fits(code, 1, MAX_CODE_BYTES) && fits(merchant, 0, MAX_MERCHANT_BYTES)
            val currencyFits = currency.length == CURRENCY_LENGTH && currency.all { it in 'A'..'Z' }
            return if (textsFit && currencyFits) OtpEventContent(code, merchant, magnitude, scale, currency) else null
        }

        private fun amount(amount: BigDecimal): Pair<ULong, Int>? {
            if (amount.signum() < 0 || amount.scale() > MAX_AMOUNT_SCALE) return null
            // Checked before expanding a negative scale, which could otherwise allocate a huge number.
            if (amount.precision().toLong() - amount.scale() > MAX_MAGNITUDE_DIGITS) return null
            val plain = if (amount.scale() < 0) amount.setScale(0) else amount
            val unscaled = plain.unscaledValue()
            return if (unscaled.bitLength() <= MAGNITUDE_BITS) unscaled.toLong().toULong() to plain.scale() else null
        }

        /** UTF-8 byte bounds, no control characters and no unpaired surrogates (OTP2-ENC-003). */
        private fun fits(text: String, min: Int, max: Int): Boolean {
            if (text.any { it <= LAST_CONTROL || it == DELETE }) return false
            val encoder = Charsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT)
            val bytes = try {
                encoder.encode(CharBuffer.wrap(text)).remaining()
            } catch (_: CharacterCodingException) {
                return false
            }
            return bytes in min..max
        }
    }
}

/** A retained event: [id] is 32 lowercase hex characters that never change while it lives. */
data class OtpEvent(val id: String, val receiptEpochSeconds: Long, val content: OtpEventContent)

/** A copy for one immediate transfer, with the whole seconds (1..600) left at that moment. */
data class LiveOtpEvent(val event: OtpEvent, val remainingLifetimeSeconds: Int)
