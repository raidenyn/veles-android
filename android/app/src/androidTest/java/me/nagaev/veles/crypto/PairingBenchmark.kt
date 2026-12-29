package me.nagaev.veles.crypto

import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import me.nagaev.veles.BuildConfig
import me.nagaev.veles.pairing.PairingCore
import me.nagaev.veles.pairing.PairingExecution
import me.nagaev.veles.pairing.VelesPairingCore
import me.nagaev.veles.session.Role
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.security.SecureRandom

private const val WARMUP = 10
private const val PAIRINGS = 100
private const val NANOS_PER_MILLI = 1_000_000.0
private const val CODES = 1_000_000
private const val ID_BYTES = 16
private const val NONCE_BYTES = 16

/**
 * The pairing benchmark of the phone: 100 pairings after a warm-up of 10, written as a record for
 * `docs/checks/pairing_benchmark.py`. Only the phone's own work is counted (start, exchange,
 * confirm, finish); the other side runs on the same core, outside the count. The core is the
 * release build of the Rust library, which every variant of the app packages; the record names
 * the build type of the app around it.
 *
 * It is run by hand and skipped otherwise. `adb shell am instrument` keeps the app, and with it
 * the record; the Gradle connected task removes both.
 *
 * ```
 * adb shell am instrument -w -e class me.nagaev.veles.crypto.PairingBenchmark \
 *     -e velesBenchmark true -e velesCommit <id> \
 *     me.nagaev.veles.debug.test/androidx.test.runner.AndroidJUnitRunner
 * adb pull /sdcard/Android/data/me.nagaev.veles.debug/files/pairing-benchmark.json
 * ```
 */
@RunWith(AndroidJUnit4::class)
class PairingBenchmark {
    private val random = SecureRandom()
    private val core: PairingCore = VelesPairingCore()

    @Test
    fun measure() {
        val arguments = InstrumentationRegistry.getArguments()
        assumeTrue("velesBenchmark=true runs the benchmark", arguments.getString("velesBenchmark") == "true")
        val commit = requireNotNull(arguments.getString("velesCommit")) { "velesCommit=<id> names the build" }

        val times = List(WARMUP + PAIRINGS) { pairOnce() }.drop(WARMUP)

        assertEquals(0, core.openHandles())
        write(commit, times)
    }

    /** The time of the phone's steps in one pairing with a new code and context, in milliseconds. */
    private fun pairOnce(): Double {
        var nanos = 0L
        fun <T> timed(step: () -> T): T {
            val before = System.nanoTime()
            val result = step()
            nanos += System.nanoTime() - before
            return result
        }
        val code = random.nextInt(CODES).toString().padStart(6, '0').toByteArray(Charsets.US_ASCII)
        val context = context()
        val clientCode = code.copyOf()

        val started = timed { core.start(Role.PHONE, code, context) }
        PairingExecution(core, started.handle).use { phone ->
            val other = core.start(Role.CLIENT, clientCode, context)
            PairingExecution(core, other.handle).use { client ->
                val ca = timed { phone.exchange(other.point) }
                client.exchange(started.point)
                val cb = client.confirm(ca)
                timed { phone.confirm(cb) }
                val key = timed { phone.finish() }
                assertArrayEquals(client.finish(), key)
            }
        }
        return nanos / NANOS_PER_MILLI
    }

    /** A public context as a real pairing builds it, with a new id and new nonces. */
    private fun context(): ByteArray {
        val bytes = ByteArrayOutputStream()
        val caps = byteArrayOf(0x01, 0x02)
        DataOutputStream(bytes).run {
            writeBytes("Veles SPAKE2 public context v1")
            repeat(3) { writeShort(1) }
            write(randomBytes(ID_BYTES))
            write(byteArrayOf(0x01, 0x02))
            write(randomBytes(NONCE_BYTES))
            write(randomBytes(NONCE_BYTES))
            repeat(2) {
                writeShort(caps.size)
                write(caps)
            }
        }
        return bytes.toByteArray()
    }

    private fun randomBytes(size: Int) = ByteArray(size).also(random::nextBytes)

    private fun write(commit: String, times: List<Double>) {
        val record = JSONObject()
            .put("schema", 1)
            .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("system", "Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})")
            .put("versions", JSONObject().put("app", BuildConfig.VERSION_NAME).put("appBuildType", BuildConfig.BUILD_TYPE))
            .put("commit", commit)
            .put("warmup", WARMUP)
            .put("endpoint", "phone")
            .put("times_ms", JSONArray(times))
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        File(context.getExternalFilesDir(null), "pairing-benchmark.json").writeText(record.toString(2) + "\n")
    }
}
