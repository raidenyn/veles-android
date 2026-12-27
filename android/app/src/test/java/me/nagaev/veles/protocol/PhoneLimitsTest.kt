package me.nagaev.veles.protocol

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import me.nagaev.veles.delivery.LIFETIME_MILLIS
import me.nagaev.veles.delivery.MAX_AMOUNT_SCALE
import me.nagaev.veles.delivery.MAX_CODE_BYTES
import me.nagaev.veles.delivery.MAX_EVENTS
import me.nagaev.veles.delivery.MAX_MERCHANT_BYTES
import me.nagaev.veles.delivery.PUSH_ACK_TIMEOUT_MILLIS
import me.nagaev.veles.delivery.PUSH_MAX_RETRANSMITS
import me.nagaev.veles.pairing.EnrollmentRecords
import me.nagaev.veles.pairing.PairingFrames
import me.nagaev.veles.pairing.PairingLimits
import me.nagaev.veles.session.PreAuthCodec
import me.nagaev.veles.session.RecordCodec
import me.nagaev.veles.session.SessionLimits
import me.nagaev.veles.sharing.GattTransport
import me.nagaev.veles.trust.PENDING_LIFETIME_MILLIS
import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneLimitsTest {
    private val authoritative: Map<String, String> = Json.parseToJsonElement(
        checkNotNull(javaClass.getResourceAsStream("/limits.json")) { "missing /limits.json" }
            .use { it.readBytes().decodeToString() },
    ).jsonObject.getValue("limits").jsonArray.associate {
        val entry = it.jsonObject
        (entry.getValue("name") as JsonPrimitive).content to (entry.getValue("value") as JsonPrimitive).content
    }

    private val pairing = PairingLimits()

    private fun seconds(millis: Long): Long = millis / 1_000

    private fun pairingLimits(): Map<String, Any> = mapOf(
        "pairing_window_seconds" to pairing.pairingWindowSeconds,
        "pairing_attempts_per_pairing_id" to pairing.attemptsPerPairingId,
        "pairing_rolling_attempts_interval_seconds" to pairing.rollingAttemptsIntervalSeconds,
        "pairing_rolling_attempts_max" to pairing.rollingAttemptsMax,
        "spake_operations_in_flight" to pairing.spakeOperationsInFlight,
        "fresh_pa_per_connection" to pairing.freshPaPerConnection,
        "fresh_pa_rolling_interval_seconds" to pairing.freshPaRollingIntervalSeconds,
        "fresh_pa_rolling_max" to pairing.freshPaRollingMax,
        "pairing_malformed_connections_rolling_max" to pairing.malformedConnectionsRollingMax,
        "pairing_malformed_rolling_interval_seconds" to pairing.malformedRollingIntervalSeconds,
        "pairing_request_rolling_max" to pairing.requestRollingMax,
        "pairing_request_rolling_interval_seconds" to pairing.requestRollingIntervalSeconds,
        "pairing_request_inactivity_timeout_seconds" to pairing.requestInactivityTimeoutSeconds,
    )

    private fun transportLimits(): Map<String, Any> = mapOf(
        "gatt_max_clients" to GattTransport.MAX_CLIENTS,
        "gatt_mtu_min" to GattTransport.MIN_MTU,
        "gatt_mtu_max" to GattTransport.MAX_MTU,
        "gatt_attribute_value_max_bytes" to GattTransport.ATTRIBUTE_VALUE_MAX,
        "fragment_payload_bytes_at_min_mtu" to GattTransport.payloadBudget(GattTransport.MIN_MTU),
        "fragment_payload_bytes_at_attribute_max" to GattTransport.payloadBudget(GattTransport.MAX_MTU),
        "fragment_index_max" to GattTransport.MAX_FRAGMENT_INDEX,
        "fragment_transaction_id_min" to GattTransport.FIRST_TRANSACTION_ID,
        "fragment_transaction_count_max_per_peer" to GattTransport.MAX_INCOMPLETE_PER_PEER,
        "reassembly_incomplete_max_per_peer" to GattTransport.MAX_INCOMPLETE_PER_PEER,
        "reassembly_bytes_max_per_peer" to GattTransport.MAX_REASSEMBLY_BYTES_PER_PEER,
        "reassembly_incomplete_max_global" to GattTransport.MAX_INCOMPLETE_GLOBAL,
        "reassembly_bytes_max_global" to GattTransport.MAX_REASSEMBLY_BYTES_GLOBAL,
        "deliver_queue_messages_max_per_peer" to GattTransport.MAX_QUEUE_MESSAGES_PER_PEER,
        "deliver_queue_bytes_max_per_peer" to GattTransport.MAX_QUEUE_BYTES_PER_PEER,
        "deliver_queue_messages_max_global" to GattTransport.MAX_QUEUE_MESSAGES_GLOBAL,
        "deliver_queue_bytes_max_global" to GattTransport.MAX_QUEUE_BYTES_GLOBAL,
        "fragment_timeout_seconds" to seconds(GattTransport.PARTIAL_TIMEOUT_MS),
        "record_max_bytes" to GattTransport.MAX_RECORD_BYTES,
    )

    private fun recordLimits(): Map<String, Any> = mapOf(
        "record_ciphertext_max_bytes" to RecordCodec.MAX_CIPHERTEXT,
        "app_error_reason_max_bytes" to RecordCodec.APP_ERROR_MAX_REASON,
        "pending_record_max_bytes" to RecordCodec.ENROLL_IDENTITY_MAX,
        "pending_record_body_max_bytes" to EnrollmentRecords.BODY_MAX_BYTES,
        "identity_label_max_bytes" to EnrollmentRecords.LABEL_MAX_BYTES,
        "spake_context_max_bytes" to EnrollmentRecords.MAX_CONTEXT_BYTES,
        "frame_total_max_bytes" to PreAuthCodec.MAX_FRAME,
        "sequence_max" to SessionLimits.SEQUENCE_MAX,
        "reconnect_idle_timeout_seconds" to seconds(SessionLimits.IDLE_TIMEOUT_MS),
        "heartbeat_min_interval_seconds" to seconds(SessionLimits.HEARTBEAT_MIN_INTERVAL_MS),
        "disconnect_cleanup_max_seconds" to seconds(SessionLimits.DISCONNECT_CLEANUP_MAX_MS),
    )

    private fun deliveryLimits(): Map<String, Any> = mapOf(
        "pending_record_expiry_seconds" to seconds(PENDING_LIFETIME_MILLIS),
        "push_ack_timeout_seconds" to seconds(PUSH_ACK_TIMEOUT_MILLIS),
        "push_max_retransmits" to PUSH_MAX_RETRANSMITS,
        "otp_events_global" to MAX_EVENTS,
        "otp_max_lifetime_seconds" to seconds(LIFETIME_MILLIS),
        "otp_code_max_bytes" to MAX_CODE_BYTES,
        "otp_merchant_max_bytes" to MAX_MERCHANT_BYTES,
        "otp_amount_scale_max" to MAX_AMOUNT_SCALE,
    )

    @Test
    fun everyProtocolLimitIsEnforcedHereOrOwnedElsewhere() {
        val enforced = pairingLimits() + transportLimits() + recordLimits() + deliveryLimits()
        val bridge = authoritative.keys.filter { it.startsWith("bridge_") }.toSet()

        // The extension pulls one at a time. The phone's push queue has one unacknowledged push by
        // its structure, which `PushQueueTest` pins, so there is no constant to compare.
        val named = enforced.keys + bridge + setOf("pull_outstanding_max", "push_outstanding_max")

        assertEquals(authoritative.keys, named)
        assertEquals(PreAuthCodec.MAX_FRAME, PairingFrames.MAX_FRAME)
        assertEquals(GattTransport.MAX_RECORD_BYTES, RecordCodec.MAX_RECORD)
        enforced.forEach { (name, value) -> assertEquals(name, authoritative[name], value.toString()) }
    }
}
