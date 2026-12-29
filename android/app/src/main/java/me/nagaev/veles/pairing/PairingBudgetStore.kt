package me.nagaev.veles.pairing

import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Where the charged pairing attempts survive the process. */
interface AttemptLog {
    /** The charged elapsed times that count for this boot, oldest first; at most five. */
    fun load(now: Long): List<Long>

    /** False when the times could not be stored. */
    fun save(times: List<Long>): Boolean
}

/** A log that keeps nothing. For tests only: the service always uses a stored log. */
object NoAttemptLog : AttemptLog {
    override fun load(now: Long): List<Long> = emptyList()

    override fun save(times: List<Long>): Boolean = true
}

/**
 * The charged attempts on disk, as one line: `v1 <boot count or -> <time> …`.
 *
 * Elapsed time starts again with the phone, so times of another boot count for nothing. Content
 * that no [save] writes counts as five attempts charged now, and is replaced once so that the
 * time runs also when the app is started again.
 */
class PairingBudgetStore(private val file: File, private val bootCount: () -> Int?) : AttemptLog {
    private class Record(val boot: Int?, val times: List<Long>)

    override fun load(now: Long): List<Long> {
        if (!file.exists()) return emptyList()
        val boot = bootCount()
        val record = read()
        return when {
            record == null -> charged(now)
            record.boot != null && boot != null && record.boot != boot -> emptyList()
            record.times.all { it <= now } -> record.times
            // In the same boot no time is in the future; without a boot count it is another boot's.
            record.boot != null && record.boot == boot -> charged(now)
            else -> emptyList()
        }
    }

    override fun save(times: List<Long>): Boolean {
        val line = (listOf(VERSION, bootCount()?.toString() ?: UNKNOWN) + times).joinToString(" ")
        val next = File(file.path + ".new")
        return try {
            file.parentFile?.mkdirs()
            FileOutputStream(next).use { out ->
                out.write(line.toByteArray(Charsets.US_ASCII))
                out.fd.sync()
            }
            next.renameTo(file)
        } catch (_: IOException) {
            false
        }
    }

    private fun charged(now: Long): List<Long> = List(MAX_TIMES) { now }.also { save(it) }

    /** Null when the content is not what [save] writes. */
    private fun read(): Record? {
        val parts = try {
            file.readText(Charsets.US_ASCII).split(" ")
        } catch (_: IOException) {
            return null
        }
        val boot = parts.getOrNull(1)?.toIntOrNull()
        val header = parts.size >= HEADER_PARTS && parts[0] == VERSION && (boot != null || parts[1] == UNKNOWN)
        val fields = parts.drop(HEADER_PARTS)
        val times = fields.mapNotNull { it.toLongOrNull() }
        val counted = times.size == fields.size && times.size <= MAX_TIMES
        val ordered = times.all { it >= 0 } && times.sorted() == times
        return if (header && counted && ordered) Record(boot, times) else null
    }

    private companion object {
        const val VERSION = "v1"
        const val UNKNOWN = "-"
        const val HEADER_PARTS = 2
        const val MAX_TIMES = 5
    }
}
