package me.nagaev.veles.sharing

import me.nagaev.veles.pairing.Outgoing
import me.nagaev.veles.session.SessionEffect
import me.nagaev.veles.session.UnpromptedApplication

/* The stateless frame checks and record erasure of [SessionHost]. */

private const val U8_MASK = 0xFF
private const val BITS_PER_BYTE = 8
private const val PAIRING_REQUEST_TYPE = 0x01
private const val PAIRING_FRAME_HEADER = 3
private const val PAIRING_FIRST_FRAME_MIN = 0x02
private const val PAIRING_FIRST_FRAME_MAX = 0x05

/**
 * Selects the pairing path for the first frame of a generation.
 *
 * `0x02`-`0x05` are unambiguous pairing frames: a protected record starts with the
 * protocol version `1` and a reconnect frame with `0x06`/`0x07`/`0x0F`, never `2`-`5`.
 * They are routed to the machine even with a broken envelope so it can count them as a
 * malformed pairing connection.
 *
 * `0x01` is shared: `pairing_request` and a protected record's first byte are both
 * `1`. The envelope length must match, so a malformed `0x01` frame (a bad length) stays
 * on the reconnect engine and gets the generic reject without spending any pairing
 * budget — reconnect traffic MUST NOT share the pairing budgets (limits.json). That is
 * the accepted boundary: the machine never sees such a frame.
 */
internal fun isPairingFrame(bytes: ByteArray): Boolean {
    if (bytes.isEmpty()) return false
    val type = bytes[0].toInt() and U8_MASK
    // The type is enough for `0x02`-`0x05`: even a one-byte frame is pairing traffic
    // and must reach the machine so it counts as a malformed pairing connection.
    if (type != PAIRING_REQUEST_TYPE) return type in PAIRING_FIRST_FRAME_MIN..PAIRING_FIRST_FRAME_MAX
    if (bytes.size < PAIRING_FRAME_HEADER) return false
    val length = ((bytes[1].toInt() and U8_MASK) shl BITS_PER_BYTE) or (bytes[2].toInt() and U8_MASK)
    return length == bytes.size - PAIRING_FRAME_HEADER
}

internal fun erase(record: OwnedRecord) {
    record.bytes.fill(0)
    record.admission.release()
}

/** Erases pairing frames that will never reach the transport. */
internal fun eraseOutgoing(outgoing: List<Outgoing>, from: Int) {
    for (index in from until outgoing.size) {
        (outgoing[index] as? Outgoing.Frame)?.bytes?.fill(0)
    }
}

/** Erases engine-owned records that will never reach the transport. */
internal fun eraseSends(effects: List<SessionEffect>, from: Int) {
    for (index in from until effects.size) {
        (effects[index] as? SessionEffect.Send)?.bytes?.fill(0)
    }
}

internal fun eraseApplications(applications: List<UnpromptedApplication>, from: Int) {
    for (index in from until applications.size) applications[index].body.fill(0)
}
