package me.nagaev.veles.session

import java.math.BigInteger
import java.security.KeyPair
import java.security.interfaces.ECPublicKey

/* The stateless wire and key encodings of [PhoneSessionEngine]. */

private const val COORDINATE_BYTES = 32
private const val POINT_BYTES = 65
private const val UNCOMPRESSED_TAG = 0x04
private const val U8_MASK = 0xFF

internal fun verifySignature(publicKey: ByteArray, transcript: ByteArray, signature: ByteArray): Boolean = try {
    EcdsaP1363.requireValid(publicKey, transcript, signature)
    true
} catch (_: SessionReject) {
    false
}

internal fun decodeFrame(bytes: ByteArray): Pair<Int, ByteArray>? = try {
    PreAuthCodec.decode(bytes)
} catch (_: SessionReject) {
    null
}

internal fun decodeClientHello(payload: ByteArray): ReconnectHello? = try {
    ReconnectHello.decode(payload, Role.CLIENT)
} catch (_: SessionReject) {
    null
}

internal fun decodeSignature(payload: ByteArray): ByteArray? = try {
    SignatureFrame.decode(payload, Role.CLIENT).signature
} catch (_: SessionReject) {
    null
}

internal fun sendFrame(type: Int, payload: ByteArray): SessionEffect.Send = SessionEffect.Send(PreAuthCodec.encode(type, payload))

internal fun isPreAuthFrame(bytes: ByteArray): Boolean = bytes.isNotEmpty() && FrameType.fromWire(bytes[0].toInt() and U8_MASK) != null

@Suppress("MaxLineLength") // ktlint keeps this expression body on one line.
internal fun isHelloFrame(bytes: ByteArray): Boolean = bytes.isNotEmpty() && (bytes[0].toInt() and U8_MASK) == FrameType.RECONNECT_HELLO.wire

internal fun point(keyPair: KeyPair): ByteArray {
    val publicKey = keyPair.public as? ECPublicKey ?: throw SessionReject()
    val point = ByteArray(POINT_BYTES)
    point[0] = UNCOMPRESSED_TAG.toByte()
    coordinate(publicKey.w.affineX).copyInto(point, 1)
    coordinate(publicKey.w.affineY).copyInto(point, 1 + COORDINATE_BYTES)
    return point
}

private fun coordinate(value: BigInteger): ByteArray {
    val raw = value.toByteArray()
    return when {
        raw.size == COORDINATE_BYTES -> raw
        raw.size > COORDINATE_BYTES -> raw.copyOfRange(raw.size - COORDINATE_BYTES, raw.size)
        else -> ByteArray(COORDINATE_BYTES - raw.size) + raw
    }
}
