package me.nagaev.veles.debugprobe

import me.nagaev.veles.sharing.ConnectionGeneration
import me.nagaev.veles.sharing.ConnectionListener
import me.nagaev.veles.sharing.RecordAdmission
import me.nagaev.veles.sharing.SessionTransport
import java.util.concurrent.atomic.AtomicReference

/** The plain record header: versions, direction, type, sequence, length and session prefix. */
internal const val RECORD_HEADER_BYTES = 23
private const val PROTOCOL_AND_SCHEMA = 1
private const val DIRECTION_OFFSET = 2
private const val TYPE_OFFSET = 3
private const val BYTE_MASK = 0xff

/** The record one `DROP_NEXT` command loses, told apart by the plain header alone. */
private enum class Fault(val direction: Int, val type: Int) {
    PUSH(direction = 2, type = 0x0203),
    ACK(direction = 1, type = 0x0204),
    ;

    val argument get() = name.lowercase()

    fun matches(bytes: ByteArray): Boolean = bytes.size > RECORD_HEADER_BYTES &&
        bytes[0].toInt() == PROTOCOL_AND_SCHEMA &&
        bytes[1].toInt() == PROTOCOL_AND_SCHEMA &&
        bytes[DIRECTION_OFFSET].toInt() == direction &&
        typeOf(bytes) == type

    private fun typeOf(bytes: ByteArray) = ((bytes[TYPE_OFFSET].toInt() and BYTE_MASK) shl Byte.SIZE_BITS) or
        (bytes[TYPE_OFFSET + 1].toInt() and BYTE_MASK)
}

/**
 * Loses exactly one outbound `push_event` or inbound `event_ack` and reports success, as a radio loss
 * after the local callback does. Debug builds only; it reads no record content.
 */
internal class RecordFaults(private val log: (String) -> Unit) {
    private val armed = AtomicReference<Fault?>(null)

    /** False for anything but `push` or `ack`; nothing is armed then. */
    fun arm(record: String?): Boolean {
        val fault = Fault.entries.firstOrNull { it.argument == record } ?: return false
        armed.set(fault)
        log("record fault armed=${fault.argument}")
        return true
    }

    private fun drops(fault: Fault, bytes: ByteArray): Boolean {
        if (!fault.matches(bytes) || !armed.compareAndSet(fault, null)) return false
        log("record fault dropped=${fault.argument}")
        return true
    }

    fun transport(next: SessionTransport): SessionTransport = object : SessionTransport by next {
        override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean =
            drops(Fault.PUSH, bytes) || next.send(gen, bytes, token)
    }

    fun listener(next: ConnectionListener): ConnectionListener = object : ConnectionListener by next {
        override fun onRecord(gen: ConnectionGeneration, bytes: ByteArray, admission: RecordAdmission) {
            if (!drops(Fault.ACK, bytes)) return next.onRecord(gen, bytes, admission)
            bytes.fill(0)
            admission.release()
        }
    }
}
