package me.nagaev.veles.sharing

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import me.nagaev.veles.pairing.PairingConnection
import me.nagaev.veles.session.PhoneSessionEngine
import me.nagaev.veles.session.SessionClass
import me.nagaev.veles.session.UnpromptedApplication
import me.nagaev.veles.trust.TrustEncoding

/* What [SessionHost] holds for one admitted connection. */

private const val QUEUE_CAPACITY = 32

internal class OwnedRecord(val bytes: ByteArray, val admission: RecordAdmission)

/**
 * One requester removal exchange (design D4). The owner awaits [result]; [deadlineAt] is
 * compared with the injected clock on each existing tick.
 */
internal class RemovalWait(val result: CompletableDeferred<RemovalResult>) {
    /** `Long.MAX_VALUE` until the request is sealed, so an unarmed wait can never expire. */
    @Volatile var deadlineAt = Long.MAX_VALUE
}

internal sealed interface Step {
    class Inbound(val record: OwnedRecord) : Step
    class Completion(val token: Long, val ok: Boolean) : Step
    data object Tick : Step

    /** A caller waits for [result]; teardown fails every one that is still registered. */
    sealed class Awaited(val result: CompletableDeferred<Boolean>) : Step
    class Application(val type: Int, val body: ByteArray, result: CompletableDeferred<Boolean>) : Awaited(result)
    class Prepared(
        val records: suspend () -> List<UnpromptedApplication>,
        result: CompletableDeferred<Boolean>,
    ) : Awaited(result)
    class RemovalStart(val wait: RemovalWait) : Step
    data object Teardown : Step
}

internal class Live(val gen: ConnectionGeneration) {
    val mutex = Mutex()

    /**
     * The reconnect engine, created eagerly so an idle connection still has the
     * handshake deadline. The first `pairing_request` tears it down and switches this
     * generation to [pairing].
     */
    @Volatile var engine: PhoneSessionEngine? = null

    /** The pairing machine, created only for a generation whose first frame is `0x01`. */
    @Volatile var pairing: PairingConnection? = null

    /**
     * Set by the first dispatched frame. Only that frame selects the path: later frames
     * always follow the chosen machine or engine (guarded by [mutex], like dispatch).
     */
    var firstFrameSeen = false

    /** Bounded FIFO: inbound is capped by the GATT ingress budget; the rest is slack. */
    val queue = Channel<Step>(QUEUE_CAPACITY)

    @Volatile var ended = false

    @Volatile var tick: Job? = null

    /** At most one tick step may be queued, so a saturated worker cannot exhaust the queue. */
    val tickQueued = java.util.concurrent.atomic.AtomicBoolean(false)

    /** Records handed in through [onRecord] and not yet erased; guarded by [registry]. */
    val inbound = LinkedHashSet<OwnedRecord>()

    /** Senders waiting on a queued application step; all of them are failed on teardown. */
    val applications = LinkedHashSet<Step.Awaited>()

    /** Set once the engine reports authentication; volatile so the probe can query it safely. */
    @Volatile var sessionClass: SessionClass? = null

    @Volatile var peerId: ByteArray? = null

    @Volatile var sessionIdPrefix: ByteArray? = null

    /**
     * Completes when [teardownLocked] has erased this generation (design D8). A peer
     * termination awaits it, so "the call returned" means "the generation ended".
     */
    val endedSignal = CompletableDeferred<Unit>()

    /**
     * The requester's in-flight removal exchange (design D4), or null. Written under
     * [registry] by [requestRemoval], [settleRemoval] and [teardownLocked].
     */
    @Volatile var removal: RemovalWait? = null

    /** True when this generation is bound to [peerIdHex]; never by a label or address. */
    fun isBoundTo(peerIdHex: String): Boolean {
        val authenticated = peerId?.let(TrustEncoding::hex)
        return authenticated == peerIdHex || pairing?.boundPeerId() == peerIdHex
    }
}
