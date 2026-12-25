package me.nagaev.veles.delivery

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

private val INSTALLATION_ID = ByteArray(16) { it.toByte() }

class OtpRecordCodecTest {

    private val fixtures: Map<String, JsonObject> by lazy {
        val text = checkNotNull(javaClass.getResourceAsStream("/fixtures/encoding.json")).readBytes().decodeToString()
        Json.parseToJsonElement(text).jsonObject.getValue("fixtures").jsonArray
            .map { it.jsonObject }
            .associateBy { it.str("id") }
    }

    private fun JsonObject.str(key: String) = getValue(key).jsonPrimitive.content

    private fun fixture(id: String) = fixtures.getValue(id)

    private fun fixtureBytes(id: String) = hex(fixture(id).getValue("input").jsonObject.str("bytes"))

    private fun fixtureFields(id: String) = fixture(id).getValue("expected").jsonObject.getValue("fields").jsonObject

    private fun hex(text: String) = ByteArray(text.length / 2) { text.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    private fun event(fields: JsonObject) = LiveOtpEvent(
        event = OtpEvent(
            id = fields.str("event_id").removePrefix("0x"),
            receiptEpochSeconds = fields.str("receipt_epoch_seconds").toULong().toLong(),
            content = OtpEventContent(
                code = fields.str("code"),
                merchant = fields.str("merchant"),
                amountMagnitude = fields.str("amount_magnitude").toULong(),
                amountScale = fields.str("amount_scale").toInt(),
                currency = fields.str("currency"),
            ),
        ),
        remainingLifetimeSeconds = fields.str("remaining_lifetime").toInt(),
    )

    private fun installationId(fields: JsonObject) = hex(fields.str("phone_installation_id").removePrefix("0x"))

    @Test
    fun `encodes the shared fixtures`() {
        for (id in listOf("enc-body-otp-event-max-bounds", "enc-body-otp-event-min", "enc-body-otp-event-multibyte-code")) {
            val fields = fixtureFields(id)
            val body = OtpRecordCodec.pullEvents(installationId(fields), listOf(event(fields)))
            assertArrayEquals(id, byteArrayOf(1) + fixtureBytes(id), body)
        }
    }

    @Test
    fun `encodes five events`() {
        val events = fixtureFields("enc-body-pull-events-five").getValue("events").jsonArray.map { it.jsonObject }

        val body = OtpRecordCodec.pullEvents(installationId(events.first()), events.map(::event))

        assertArrayEquals(fixtureBytes("enc-body-pull-events-five"), body)
    }

    @Test
    fun `empty list is one zero byte`() {
        assertArrayEquals(byteArrayOf(0), OtpRecordCodec.pullEvents(INSTALLATION_ID, emptyList()))
    }

    @Test
    fun `more than five events is a programming error`() {
        val one = LiveOtpEvent(OtpEvent("ab".repeat(16), 0, OtpEventContent("918273", "Shop", 1uL, 0, "THB")), 60)

        val error = assertThrows(IllegalArgumentException::class.java) {
            OtpRecordCodec.pullEvents(INSTALLATION_ID, List(6) { one })
        }

        assertFalse(error.message.orEmpty().contains("918273"))
        assertFalse(error.message.orEmpty().contains("Shop"))
    }

    @Test
    fun `installation id must be 16 bytes`() {
        for (size in listOf(0, 15)) {
            assertThrows(IllegalArgumentException::class.java) { OtpRecordCodec.pullEvents(ByteArray(size), emptyList()) }
        }
    }

    @Test
    fun `blocked report`() {
        assertArrayEquals(hex("0009"), OtpRecordCodec.blockedReport(DeliveryPolicy.UNLOCKED_ONLY, PhoneState(true, false)))
        assertArrayEquals(hex("0008"), OtpRecordCodec.blockedReport(DeliveryPolicy.UNLOCKED_ONLY, PhoneState(false, false)))
        assertArrayEquals(hex("010a"), OtpRecordCodec.blockedReport(DeliveryPolicy.DISPLAY_ON, PhoneState(false, true)))
    }

    @Test
    fun `blocked report refuses an allowed state`() {
        assertThrows(IllegalArgumentException::class.java) {
            OtpRecordCodec.blockedReport(DeliveryPolicy.ALWAYS, PhoneState(false, false))
        }
        assertThrows(IllegalArgumentException::class.java) {
            OtpRecordCodec.blockedReport(DeliveryPolicy.DISPLAY_ON, PhoneState(true, false))
        }
    }

    @Test
    fun `push body is one event without a count`() {
        for (id in listOf("enc-body-otp-event-max-bounds", "enc-body-otp-event-min", "enc-body-otp-event-multibyte-code")) {
            val fields = fixtureFields(id)
            assertArrayEquals(id, fixtureBytes(id), OtpRecordCodec.pushEvent(installationId(fields), event(fields)))
        }
    }

    @Test
    fun `push refuses a wrong installation id length`() {
        val one = LiveOtpEvent(OtpEvent("ab".repeat(16), 0, OtpEventContent("918273", "Shop", 1uL, 0, "THB")), 60)

        val error = assertThrows(IllegalArgumentException::class.java) { OtpRecordCodec.pushEvent(ByteArray(15), one) }

        assertFalse(error.message.orEmpty().contains("918273"))
    }

    @Test
    fun `notice of an eligible phone`() {
        assertArrayEquals(hex("0204"), OtpRecordCodec.policyNotice(DeliveryPolicy.ALWAYS, PhoneState(false, false)))
        assertArrayEquals(
            fixtureBytes("enc-body-phone-policy-state-always-eligible"),
            OtpRecordCodec.policyNotice(DeliveryPolicy.ALWAYS, PhoneState(interactive = false, unlocked = false)),
        )
    }

    @Test
    fun `notice of a blocked phone`() {
        assertArrayEquals(hex("0001"), OtpRecordCodec.policyNotice(DeliveryPolicy.UNLOCKED_ONLY, PhoneState(true, false)))
        for (policy in DeliveryPolicy.entries) {
            for (state in listOf(false, true).flatMap { a -> listOf(false, true).map { PhoneState(a, it) } }) {
                val flags = OtpRecordCodec.policyNotice(policy, state)[1].toInt()
                assertEquals(0, flags and 0x08)
                assertEquals(policy.allows(state), flags and 0x04 != 0)
            }
        }
    }
}
