package me.nagaev.veles.pairing

import android.os.SystemClock
import java.security.SecureRandom

/** The result of [PairingWindow.open]: the wire id and the in-memory code to show. */
data class Opened(val pairingId: ByteArray, val code: PairingCode)

/** How the latest window ended; [atMillis] is the deadline for an expiry. */
data class WindowEnd(val expired: Boolean, val atMillis: Long)

/** One consistent read of the window: [end] is null while it is open and before the first one. */
data class WindowSnapshot(val generation: Int, val remainingMillis: Long?, val end: WindowEnd?)

/**
 * The phone's single pairing window.
 *
 * At most one window is open; it lasts 300 s on the injected monotonic clock
 * (convention: [SystemClock.elapsedRealtime]). Expiry is checked on every access, so
 * every observation and every password-sensitive deadline check after 300 s sees a
 * closed window with an erased code; the owner also calls [closeExpired] at the
 * deadline, so that the code goes when nothing reads the window. Nothing is persisted: a process
 * restart starts with no window and no code by construction.
 */
class PairingWindow(
    private val clock: () -> Long = SystemClock::elapsedRealtime,
    private val random: SecureRandom = SecureRandom(),
) {
    private val lock = Any()
    private var openedAt = 0L
    private var id: ByteArray? = null
    private var code: PairingCode? = null
    private var generation = 0
    private var end: WindowEnd? = null

    /** True while a window is open; a window at or past 300 s is closed first. */
    fun isOpen(): Boolean = synchronized(lock) {
        expireIfNeeded(clock())
        code != null
    }

    /** The current 128-bit pairing id, or an empty array when no window is open. */
    val pairingId: ByteArray
        get() = synchronized(lock) {
            expireIfNeeded(clock())
            id?.copyOf() ?: ByteArray(0)
        }

    /**
     * Opens the window and draws a fresh 128-bit id and six-digit code.
     *
     * A second open while the window is live is refused without drawing anything or
     * changing the open window.
     */
    fun open(): Opened = synchronized(lock) {
        val now = clock()
        expireIfNeeded(now)
        check(code == null) { "pairing window already open" }
        val pairingId = ByteArray(PAIRING_ID_BYTES).also(random::nextBytes)
        val pairingCode = PairingCode.draw(random)
        id = pairingId
        code = pairingCode
        openedAt = now
        generation += 1
        end = null
        Opened(pairingId.copyOf(), pairingCode)
    }

    /**
     * The six ASCII digits, handed only to the core's `start`. Throws when no window
     * is open (including after expiry or cancel).
     */
    fun codeBytes(): ByteArray = synchronized(lock) {
        expireIfNeeded(clock())
        val current = code ?: error("pairing window is not open")
        current.copyBytes()
    }

    /** Closes the window early and erases the code. Cancelling a closed window is a no-op. */
    fun cancel() = synchronized(lock) {
        val now = clock()
        expireIfNeeded(now)
        if (code != null) end = WindowEnd(expired = false, atMillis = now)
        clear()
    }

    /**
     * True when [generation] is the latest window and its deadline ended it, in this call or in
     * an earlier access. Any other generation is left alone. [onClosed] runs before a later
     * window can open, so that what it clears belongs to this one; it must not take a lock under
     * which this window is read.
     */
    fun closeExpired(generation: Int, onClosed: () -> Unit = {}): Boolean = synchronized(lock) {
        expireIfNeeded(clock())
        val expired = generation == this.generation && end?.expired == true
        if (expired) onClosed()
        expired
    }

    /** The state of the latest window; a window at or past 300 s is closed first. */
    fun snapshot(): WindowSnapshot = synchronized(lock) {
        val now = clock()
        expireIfNeeded(now)
        WindowSnapshot(generation, if (code != null) WINDOW_MILLIS - (now - openedAt) else null, end)
    }

    private fun expireIfNeeded(now: Long) {
        if (code == null) return
        if (now - openedAt < WINDOW_MILLIS) return
        end = WindowEnd(expired = true, atMillis = openedAt + WINDOW_MILLIS)
        clear()
    }

    private fun clear() {
        code?.erase()
        code = null
        id?.fill(0)
        id = null
        openedAt = 0L
    }

    private companion object {
        const val WINDOW_MILLIS = 300_000L
        const val PAIRING_ID_BYTES = 16
    }
}
