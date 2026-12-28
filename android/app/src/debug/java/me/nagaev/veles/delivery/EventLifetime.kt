package me.nagaev.veles.delivery

private const val MILLIS_PER_SECOND = 1_000L
private const val SHORTEST_SECONDS = 5

/**
 * The lifetime of new events in a debug build: a device check of the expiry need not wait ten
 * minutes. It is kept in memory only, so a restart of the app restores the normal value.
 */
internal object ShortLifetime {
    const val REPLY = "VelesLifetime"

    @Volatile
    private var lifetime = LIFETIME_MILLIS

    /** False, and no change, for a value outside 5 seconds to the normal lifetime. */
    fun set(seconds: Int): Boolean {
        val accepted = seconds in SHORTEST_SECONDS..(LIFETIME_MILLIS / MILLIS_PER_SECOND)
        if (accepted) lifetime = seconds * MILLIS_PER_SECOND
        return accepted
    }

    fun millis(): Long = lifetime
}

/** How long a new event lives. */
internal fun eventLifetimeMillis(): Long = ShortLifetime.millis()
