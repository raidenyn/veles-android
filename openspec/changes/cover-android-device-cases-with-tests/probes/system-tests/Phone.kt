package me.nagaev.veles.system

import android.app.Instrumentation
import android.os.ParcelFileDescriptor
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield

private const val BOUND_MILLIS = 30_000L

/** The phone as a person with a shell sees it. Only made-up codes are posted. */
internal class Phone(instrumentation: Instrumentation, private val app: String) {
    private val ui = instrumentation.uiAutomation

    fun shell(command: String): String {
        val (output, input) = ui.executeShellCommandRw("sh")
        ParcelFileDescriptor.AutoCloseOutputStream(input).use { it.write("$command\n".toByteArray()) }
        return ParcelFileDescriptor.AutoCloseInputStream(output).use { it.readBytes().decodeToString() }
    }

    /** Reads until [read] gives a value. Each read is a command on the phone; nothing sleeps. */
    fun <T : Any> await(what: String, read: () -> T?): T = runBlocking {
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
            throw AssertionError("Not within $BOUND_MILLIS ms: $what")
        }
    }

    fun awaitTrue(what: String, read: () -> Boolean) {
        await(what) { if (read()) Unit else null }
    }

    fun pid(): String? = shell("pidof $app").trim().ifEmpty { null }

    fun sharingRuns(): Boolean = shell("dumpsys activity services $app")
        .substringAfter("sharing.SharingService", "").substringBefore("* ServiceRecord").contains("isForeground=true")

    private fun probe(action: String) = shell(
        "am broadcast -n $app/me.nagaev.veles.debugprobe.DeliveryDebugReceiver -a me.nagaev.veles.debug.$action",
    )

    fun delivery(): String = probe("DELIVERY_STATUS").substringAfter("data=\"").substringBefore('"')

    /** `package/channel` of each notification that is not a group summary or the sharing one. */
    fun notifications(pkg: String): Set<String> = Regex("""NotificationRecord\(\S+ pkg=(\S+) .*? id=(-?\d+) tag=(\S+) .*?channel=(\S+)""")
        .findAll(shell("dumpsys notification --noredact"))
        .filter { it.groupValues[1] == pkg && it.groupValues[3] != "ranker_group" && !it.groupValues[4].startsWith("VelesSharing") }
        .map { "${it.groupValues[2]}/${it.groupValues[3]}" }.toSet()

    fun post(tag: String, text: String) {
        shell("cmd notification post -S bigtext -t UOB $tag '$text'")
    }

    /** Compose answers no search by text, so the tree is walked. */
    private fun nodes(text: String): List<AccessibilityNodeInfo> = generateSequence(listOfNotNull(ui.rootInActiveWindow)) { level ->
        level.flatMap { node -> (0 until node.childCount).mapNotNull(node::getChild) }.ifEmpty { null }
    }.flatten().filter { it.text?.contains(text) == true }.toList()

    fun shows(text: String): Boolean = nodes(text).isNotEmpty()

    fun click(text: String): Boolean {
        var node = nodes(text).firstOrNull()
        while (node != null && !node.isClickable) node = node.parent
        val clicked = node?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
        // Until the screen shows what the tap did: a second tap would take it back.
        if (clicked) runCatching { ui.waitForIdle(300, 5_000) }
        return clicked
    }
}
