package me.nagaev.veles.sharing

import me.nagaev.veles.pairing.PairingLimits
import me.nagaev.veles.pairing.PairingWindow
import me.nagaev.veles.pairing.WindowSnapshot

/** What the pairing part of the UI shows; it never carries the code. */
internal sealed interface PairingPhase {
    data object Idle : PairingPhase

    data class Open(val generation: Int, val remainingMillis: Long) : PairingPhase

    /** The code was accepted; the other device's identity is not authenticated yet. */
    data object Finishing : PairingPhase

    data class Paired(val fingerprint: String) : PairingPhase

    data object Expired : PairingPhase

    data object Failed : PairingPhase
}

/**
 * Derives the phase from the one pairing window on each read. It stores only which window was
 * dismissed and the fingerprint of one window.
 */
internal class PairingControl(
    private val window: PairingWindow,
    private val clock: () -> Long,
    private val onOpened: (WindowSnapshot) -> Unit,
) {
    private val lock = Any()
    private var dismissedGeneration = 0
    private var fingerprint: Pair<Int, String>? = null

    /** False when a window is already open. */
    fun start(): Boolean = synchronized(lock) {
        if (window.isOpen()) {
            false
        } else {
            window.open()
            onOpened(window.snapshot())
            true
        }
    }

    /** Closes the window and hides it. */
    fun cancel() = synchronized(lock) {
        window.cancel()
        dismissedGeneration = window.snapshot().generation
    }

    /** Hides a final phase; an open or finishing one stays. */
    fun dismiss() = synchronized(lock) {
        val snapshot = window.snapshot()
        val phase = phaseOf(snapshot)
        if (phase !is PairingPhase.Open && phase != PairingPhase.Finishing) {
            dismissedGeneration = snapshot.generation
        }
    }

    /** A fingerprint that arrives while a window is open belongs to an earlier one. */
    fun onFingerprint(display: String) = synchronized(lock) {
        val snapshot = window.snapshot()
        if (snapshot.remainingMillis == null) fingerprint = snapshot.generation to display
    }

    fun phase(): PairingPhase = synchronized(lock) { phaseOf(window.snapshot()) }

    /** The code of the open window for on-screen text; the byte copy is erased here. */
    fun code(): String? = synchronized(lock) {
        if (!window.isOpen()) return null
        val bytes = runCatching { window.codeBytes() }.getOrNull() ?: return null
        String(bytes, Charsets.US_ASCII).also { bytes.fill(0) }
    }

    @Suppress("ReturnCount") // The ordered rules of design D4, one per line.
    private fun phaseOf(snapshot: WindowSnapshot): PairingPhase {
        snapshot.remainingMillis?.let { return PairingPhase.Open(snapshot.generation, it) }
        val end = snapshot.end ?: return PairingPhase.Idle
        if (dismissedGeneration == snapshot.generation) return PairingPhase.Idle
        fingerprint?.let { (generation, display) ->
            if (generation == snapshot.generation) return PairingPhase.Paired(display)
        }
        if (end.expired) return PairingPhase.Expired
        val waiting = clock() - end.atMillis < PairingLimits().requestInactivityTimeoutMillis
        return if (waiting) PairingPhase.Finishing else PairingPhase.Failed
    }
}
