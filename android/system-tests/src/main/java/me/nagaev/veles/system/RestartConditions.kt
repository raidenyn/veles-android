package me.nagaev.veles.system

// Longer than the longest wait, and it ends by itself when a test dies.
private const val EXEMPTION_MILLIS = 2 * BOUND_MILLIS

private const val RECORD_LINES = 20

/**
 * Under memory pressure Android puts off the restart of a service, by up to 70 s, and how much memory the
 * emulator has left is chance.
 */
internal fun Phone.fixMemoryLevel() {
    shell("cmd activity memory-factor set NORMAL")
}

/**
 * Android 13 counts an app without a process as idle, and it may drop the restart of the app's service
 * before the new process has reported. An exempt app keeps the restart.
 */
internal fun Phone.exemptFromIdleLimits() {
    shell("cmd deviceidle tempwhitelist -d $EXEMPTION_MILLIS $app")
}

internal fun Phone.putBackRestartConditions() {
    shell("cmd activity memory-factor reset")
    shell("cmd deviceidle tempwhitelist -r $app")
}

/** The last things Android did with the app's processes and services. These lines hold no notification. */
internal fun Phone.processRecord(): String = shell("logcat -b events -d | grep -E ' am_[a-z_]+ *: .*$app' | tail -n $RECORD_LINES")
