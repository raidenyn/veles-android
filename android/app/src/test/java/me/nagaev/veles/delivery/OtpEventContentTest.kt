package me.nagaev.veles.delivery

import me.nagaev.veles.otp.handlers.Money
import me.nagaev.veles.otp.handlers.Otp
import me.nagaev.veles.otp.handlers.OtpMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.math.BigDecimal

class OtpEventContentTest {
    private fun message(
        code: String = "123456",
        merchant: String = "Shop",
        amount: BigDecimal = BigDecimal("100.50"),
        currency: String = "THB",
    ) = OtpMessage(Otp(value = code, id = "ABCD"), Money(amount, currency), merchant)

    private fun content(message: OtpMessage) = OtpEventContent.from(message)

    @Test fun `maps a matched message exactly`() {
        val content = content(message())!!
        assertEquals("123456", content.code)
        assertEquals("Shop", content.merchant)
        assertEquals(10050uL, content.amountMagnitude)
        assertEquals(2, content.amountScale)
        assertEquals("THB", content.currency)
    }

    @Test fun `code bounds are 1 to 16 bytes`() {
        assertNull(content(message(code = "")))
        assertNull(content(message(code = "a".repeat(17))))
        assertNotNull(content(message(code = "a".repeat(16))))
    }

    @Test fun `merchant bounds count utf8 bytes`() {
        assertNotNull(content(message(merchant = "a".repeat(64))))
        assertNull(content(message(merchant = "a".repeat(65))))
        assertNotNull(content(message(merchant = "ก".repeat(21))))
        assertNull(content(message(merchant = "ก".repeat(22))))
        assertNotNull(content(message(merchant = "")))
    }

    @Test fun `control characters and broken surrogates are rejected`() {
        assertNull(content(message(merchant = "a\nb")))
        assertNull(content(message(merchant = "a\u007Fb")))
        assertNull(content(message(merchant = "a\uD800")))
        assertNull(content(message(code = "1\u00002")))
    }

    @Test fun `currency is three capital ascii letters`() {
        listOf("thb", "TH", "THBB", "฿฿฿").forEach { assertNull(it, content(message(currency = it))) }
    }

    @Test fun `amount bounds`() {
        assertNull(content(message(amount = BigDecimal("-1"))))
        assertNull(content(message(amount = BigDecimal("0.123456789"))))
        assertNull(content(message(amount = BigDecimal("18446744073709551616"))))
        val max = content(message(amount = BigDecimal("18446744073709551615")))!!
        assertEquals(ULong.MAX_VALUE, max.amountMagnitude)
        assertEquals(0, max.amountScale)
    }

    @Test fun `negative scale is expanded`() {
        val content = content(message(amount = BigDecimal("1E+3")))!!
        assertEquals(1000uL, content.amountMagnitude)
        assertEquals(0, content.amountScale)
    }

    @Test fun `extreme exponent is rejected`() {
        assertNull(content(message(amount = BigDecimal("1e999999999"))))
    }

    @Test fun `text form is redacted`() {
        val content = content(message())!!
        val event = OtpEvent("00".repeat(16), 1L, content)
        listOf(content.toString(), event.toString(), LiveOtpEvent(event, 600).toString()).forEach { text ->
            assertFalse(text, "123456" in text)
            assertFalse(text, "Shop" in text)
            assertFalse(text, "10050" in text)
        }
    }
}
