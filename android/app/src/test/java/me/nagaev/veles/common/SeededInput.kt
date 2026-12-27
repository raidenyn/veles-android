package me.nagaev.veles.common

import java.util.Random
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds

/** `VELES_CAMPAIGN_RUNS` multiplies every campaign, for the long run that the Gate C matrix cites. */
val campaignTimes: Int = System.getenv("VELES_CAMPAIGN_RUNS")?.toIntOrNull() ?: 1

val campaignTimeout: Duration = (60 * campaignTimes).seconds

/** Hostile input from a fixed seed: random bytes and changed valid messages. */
class SeededInput(seed: Long) {
    private val random = Random(seed)

    /** The last input made, which a failure prints. */
    var last: ByteArray = ByteArray(0)
        private set

    fun int(bound: Int): Int = random.nextInt(bound)

    fun bytes(max: Int): ByteArray = keep(raw(random.nextInt(max + 1)))

    /** [valid] with one change; the result always differs from it. */
    fun mutate(valid: ByteArray): ByteArray {
        var changed = change(valid)
        while (changed.contentEquals(valid)) changed = change(valid)
        return keep(changed)
    }

    private fun keep(input: ByteArray): ByteArray = input.also { last = it }

    private fun raw(size: Int): ByteArray = ByteArray(size).also(random::nextBytes)

    private fun change(valid: ByteArray): ByteArray {
        if (valid.isEmpty()) return raw(1 + int(8))
        val at = int(valid.size)
        return when (int(CHANGES)) {
            0 -> valid.copyOf().also { it[at] = (it[at].toInt() xor (1 shl int(8))).toByte() }
            1 -> valid.copyOf(at)
            2 -> valid + raw(1 + int(8))
            3 -> valid + valid.copyOfRange(at, valid.size)
            4 -> changeField(valid, at)
            else -> valid.copyOfRange(at, valid.size) + valid.copyOf(at)
        }
    }

    /** A length or counter field: two bytes get a random or an extreme value. */
    private fun changeField(valid: ByteArray, at: Int): ByteArray {
        val field = when (int(3)) {
            0 -> byteArrayOf(0, 0)
            1 -> byteArrayOf(-1, -1)
            else -> raw(2)
        }
        val changed = valid.copyOf()
        field.copyInto(changed, minOf(at, maxOf(changed.size - 2, 0)), 0, minOf(2, changed.size))
        return changed
    }

    private companion object {
        const val CHANGES = 6
    }
}

/**
 * Runs [body] a fixed number of times on the input of [seed]. A failure names the campaign, the seed,
 * the run and the last input; the input is made here, so it shows no user data.
 */
@Suppress("TooGenericExceptionCaught") // Any failure of a run is reported with its input.
inline fun campaign(name: String, seed: Long, runs: Int, body: (SeededInput, Int) -> Unit) {
    val input = SeededInput(seed)
    val executed = runs * campaignTimes
    for (run in 0 until executed) {
        try {
            body(input, run)
        } catch (failure: Throwable) {
            throw AssertionError(campaignFailure(name, seed, run, input.last), failure)
        }
    }
    println("campaign $name seed=$seed runs=$executed")
}

fun campaignFailure(name: String, seed: Long, run: Int, input: ByteArray): String {
    val hex = input.joinToString("") { "%02x".format(it) }
    return "campaign $name seed=$seed run=$run input=$hex"
}
