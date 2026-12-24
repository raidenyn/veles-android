package me.nagaev.veles.sharing

import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.nagaev.veles.trust.PeerOperations
import java.util.concurrent.atomic.AtomicLong

/** The handle on the running service and the signal that something a screen shows may have changed. */
internal object SharingRuntime {
    /** [cancelPairing] returns the running cancel; a new window is refused until it ends. */
    class Live(val peers: PeerOperations, val pairing: PairingControl, val cancelPairing: () -> Job)

    private val liveMutable = MutableStateFlow<Live?>(null)
    val live = liveMutable.asStateFlow()

    private val changesMutable = MutableStateFlow(0L)
    val changes = changesMutable.asStateFlow()

    private val resetsEnded = AtomicLong()

    /** Facade resets that ended, failed ones included. */
    val resets: Long get() = resetsEnded.get()

    fun resetEnded() {
        resetsEnded.incrementAndGet()
    }

    fun attach(value: Live) {
        liveMutable.value = value
        changed()
    }

    fun detach() {
        if (liveMutable.value == null) return
        liveMutable.value = null
        changed()
    }

    /** Reads never call this, so a read that a change triggers cannot loop. */
    fun changed() = changesMutable.update { it + 1 }
}
