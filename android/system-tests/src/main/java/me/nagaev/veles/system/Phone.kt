package me.nagaev.veles.system

import android.app.Instrumentation
import android.os.ParcelFileDescriptor
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield

// Android waits up to 11 s before it restarts a crashed service; a slow CI emulator adds to it.
internal const val BOUND_MILLIS = 60_000L

// The groups of `dumpsys notification` in NOTIFICATION.
private const val PACKAGE = 1
private const val ID = 2
private const val TAG = 3
private const val CHANNEL = 4

/** The app that posts the other notification: the shell. */
private const val SHELL_PACKAGE = "com.android.shell"

private val NOTIFICATION = Regex("""NotificationRecord\(\S+ pkg=(\S+) .*? id=(-?\d+) tag=(\S+) .*?channel=(\S+)""")

/** The phone as a person with a shell sees it. Only made-up codes are posted. */
internal class Phone(instrumentation: Instrumentation, val app: String) {
    private val ui = instrumentation.uiAutomation

    val screen = Screen(ui)

    /** `executeShellCommand` knows no quotes, so the command is written into `sh`. */
    fun shell(command: String): String {
        val (output, input) = ui.executeShellCommandRw("sh")
        ParcelFileDescriptor.AutoCloseOutputStream(input).use { it.write("$command\n".toByteArray()) }
        return ParcelFileDescriptor.AutoCloseInputStream(output).use { it.readBytes().decodeToString() }
    }

    /** Reads until [read] gives a value. Each read is a command on the phone; nothing sleeps. */
    fun <T : Any> await(state: String, read: () -> T?): T = runBlocking {
        try {
            withTimeout(BOUND_MILLIS) {
                var value = read()
                while (value == null) {
                    yield()
                    value = read()
                }
                value
            }
        } catch (_: TimeoutCancellationException) {
            throw AssertionError("Not within $BOUND_MILLIS ms: $state\n${processRecord()}")
        }
    }

    fun awaitTrue(state: String, read: () -> Boolean) {
        await(state) { if (read()) Unit else null }
    }

    fun pid(): String? = shell("pidof $app").trim().ifEmpty { null }

    private fun sharingServiceRecord(): String? = shell("dumpsys activity services $app")
        .substringAfter("sharing.SharingService", "")
        .ifEmpty { null }
        ?.substringBefore("* ServiceRecord")

    /** A service that waits for its restart is listed too, so only a foreground one runs. */
    fun sharingRuns(): Boolean = sharingServiceRecord()?.contains("isForeground=true") == true

    fun hasSharingService(): Boolean = sharingServiceRecord() != null

    /** Counts and the policy, never a code. */
    fun delivery(): String = shell(
        "am broadcast -n $app/me.nagaev.veles.debugprobe.DeliveryDebugReceiver -a me.nagaev.veles.debug.DELIVERY_STATUS",
    ).substringAfter("data=\"").substringBefore('"')

    /** `id/tag` of each notification of [pkg] that is not a group summary or the sharing one. */
    private fun notifications(pkg: String): Set<String> = NOTIFICATION.findAll(shell("dumpsys notification --noredact"))
        .map { it.groupValues }
        .filter { it[PACKAGE] == pkg && it[TAG] != "ranker_group" && !it[CHANNEL].startsWith("VelesSharing") }
        .map { "${it[ID]}/${it[TAG]}" }
        .toSet()

    fun ownNotifications(): Set<String> = notifications(app)

    fun hasStatement(tag: String): Boolean = notifications(SHELL_PACKAGE).any { it.endsWith("/$tag") }
}

private fun Phone.post(tag: String, text: String) {
    shell("cmd notification post -S bigtext -t UOB $tag '$text'")
}

internal fun Phone.postCode(tag: String, code: String) = post(tag, "For purchase THB250.00 (OTP=$code) at ShopA: Ref-AbCd.")

internal fun Phone.postStatement(tag: String) = post(tag, "Your statement is ready")
