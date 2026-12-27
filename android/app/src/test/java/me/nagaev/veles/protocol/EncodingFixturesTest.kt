package me.nagaev.veles.protocol

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.nagaev.veles.pairing.EnrollmentRecords
import me.nagaev.veles.pairing.EnrollmentReject
import me.nagaev.veles.pairing.IdentityRole
import me.nagaev.veles.pairing.PairingFrameReject
import me.nagaev.veles.pairing.PairingFrameType
import me.nagaev.veles.pairing.PairingFrames
import me.nagaev.veles.pairing.PairingRequest
import me.nagaev.veles.session.Direction
import me.nagaev.veles.session.P256
import me.nagaev.veles.session.PreAuthCodec
import me.nagaev.veles.session.ReconnectHello
import me.nagaev.veles.session.RecordCodec
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.Role
import me.nagaev.veles.session.SessionReject
import me.nagaev.veles.session.SignatureFrame
import me.nagaev.veles.session.confirmedPeerState
import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.ByteBuffer

// The examples mark a point with placeholder coordinates, which the product decoders rightly refuse as off the
// curve. The P-256 generator stands for them, so that each example is refused only for its own defect.
private val PLACEHOLDER_POINT = "04" + "11".repeat(32) + "22".repeat(32)
private const val GENERATOR = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296" +
    "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"

private class Example(val id: String, val layout: String, val bytes: ByteArray, val accepted: Boolean, val role: Role?)

/** Runs every shared example of `encoding.json` through the phone's product decoder of its layout. */
class EncodingFixturesTest {
    private val decoders: Map<String, (Example) -> Any?> = mapOf(
        "pairing_request" to { example ->
            val payload = pairingPayload(example, PairingFrameType.REQUEST)
            require(PairingRequest.parse(payload) != null)
        },
        "pairing_client_point" to { example -> P256.requireValidPoint(pairingPayload(example, PairingFrameType.PB)) },
        "pairing_confirm_b" to { example -> pairingPayload(example, PairingFrameType.CB) },
        "preauth_reject" to { example -> PreAuthCodec.decode(example.bytes) },
        "reconnect_hello" to { example ->
            ReconnectHello.decode(PreAuthCodec.decode(example.bytes).second, example.role ?: Role.CLIENT)
        },
        "reconnect_signature" to { example ->
            SignatureFrame.decode(PreAuthCodec.decode(example.bytes).second, example.role ?: Role.CLIENT)
        },
        "protected_record" to ::header,
        "enroll_identity" to { example ->
            // The phone's installation id starts the examples that carry a phone's identity.
            val role = if (example.bytes[0] == 0.toByte()) IdentityRole.PHONE else IdentityRole.CLIENT
            EnrollmentRecords.decode(example.bytes, role)
        },
        "reconnect_confirm" to { example ->
            RecordCodec.requireBody(RecordType.RECONNECT_CONFIRM.wire, example.bytes)
            require(confirmedPeerState(example.bytes.last().toInt()) != null)
        },
    ) + listOf(
        RecordType.APP_HEARTBEAT,
        RecordType.APP_ERROR,
        RecordType.ACTIVATION_COMMIT,
        RecordType.ACTIVATION_COMPLETE,
        RecordType.ACTIVATION_ACK,
        RecordType.ENROLLMENT_PREPARE,
        RecordType.PULL_REQUEST,
        RecordType.EVENT_ACK,
        RecordType.REMOVAL_REQUEST,
        RecordType.REMOVAL_RESPONSE,
    ).associate { type -> type.name.lowercase() to { example: Example -> RecordCodec.requireBody(type.wire, example.bytes) } }

    private val notDecoded = mapOf(
        "pairing_offer" to "the phone only sends it",
        "pairing_confirm_a" to "the phone only sends it",
        "otp_event" to "the phone only sends it",
        "push_event" to "the phone only sends it",
        "pull_events" to "the phone only sends it",
        "phone_policy_state" to "the phone only sends it",
        "spake_context" to "each side builds the context and never decodes one",
    )

    private fun pairingPayload(example: Example, type: PairingFrameType): ByteArray {
        val frame = PairingFrames.decode(example.bytes)
        require(frame.type == type)
        return frame.payload
    }

    /** The header checks of a record; the body is not decrypted here. */
    private fun header(example: Example) {
        val record = ByteBuffer.wrap(example.bytes)
        val direction = Direction.entries.firstOrNull { it.wire == record.get(2).toInt() } ?: Direction.CLIENT_TO_PHONE
        val sequence = record.getLong(5).toULong()
        RecordCodec.requireHeader(example.bytes, direction, sequence, example.bytes.copyOfRange(15, RecordCodec.HEADER))
    }

    private fun examples(): List<Example> {
        val stream = checkNotNull(javaClass.getResourceAsStream("/fixtures/encoding.json"))
        val root = Json.parseToJsonElement(stream.use { it.readBytes().decodeToString() }).jsonObject
        return root.getValue("fixtures").jsonArray.map { example(it.jsonObject) }
    }

    private fun example(row: JsonObject): Example {
        val input = row.getValue("input").jsonObject
        val expected = row.getValue("expected").jsonObject
        val role = expected["fields"]?.jsonObject?.get("role")?.jsonPrimitive?.content
        return Example(
            id = row.getValue("id").jsonPrimitive.content,
            layout = input.getValue("layout").jsonPrimitive.content,
            bytes = hex(input.getValue("bytes").jsonPrimitive.content.replace(PLACEHOLDER_POINT, GENERATOR)),
            accepted = expected.getValue("accepted").jsonPrimitive.boolean,
            role = role?.let { wire -> Role.entries.first { it.wire == wire.removePrefix("0x").toInt(16) } },
        )
    }

    private fun hex(text: String): ByteArray = ByteArray(text.length / 2) { text.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    private fun accepts(decode: (Example) -> Any?, example: Example): Boolean = try {
        decode(example)
        true
    } catch (_: SessionReject) {
        false
    } catch (_: PairingFrameReject) {
        false
    } catch (_: EnrollmentReject) {
        false
    } catch (_: IllegalArgumentException) {
        // A `require` above: the parser returned no value.
        false
    }

    @Test fun everyLayoutIsRunOrListed() {
        assertEquals(emptySet<String>(), decoders.keys intersect notDecoded.keys)
        assertEquals(emptyList<String>(), examples().map { it.layout }.distinct() - decoders.keys - notDecoded.keys)
    }

    @Test fun everyExampleGetsItsExpectedResult() {
        val wrong = examples().filter { example ->
            val decode = decoders[example.layout] ?: return@filter false
            accepts(decode, example) != example.accepted
        }
        assertEquals(emptyList<String>(), wrong.map { it.id })
    }
}
