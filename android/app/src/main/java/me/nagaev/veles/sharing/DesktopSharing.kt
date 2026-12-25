package me.nagaev.veles.sharing

import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.StateFlow
import me.nagaev.veles.trust.ActivationVerifier
import me.nagaev.veles.trust.PeerOperations
import me.nagaev.veles.trust.PeerRevocationCoordinator
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustException
import me.nagaev.veles.trust.TrustStatus
import me.nagaev.veles.trust.createAndroidTrustRepository

internal enum class RemoveOutcome { REMOVED_BOTH, REMOVED_HERE, FAILED }

/** The one way from the UI into the transport. None of it carries an OTP. */
@Suppress("TooManyFunctions") // The one facade: every transport operation the UI has.
internal interface DesktopSharing {
    val enabled: StateFlow<Boolean>
    val availability: StateFlow<SharingAvailability>
    val trustStatus: StateFlow<TrustStatus>

    /** A device was refused because the limit is reached, and no connected one has left since. */
    val deviceRefused: StateFlow<Boolean>

    /** Grows whenever a peer, a session, the pairing window or the running service may have changed. */
    val changes: StateFlow<Long>

    fun start()
    fun stop()
    fun recheck()

    fun pairing(): PairingPhase
    fun pairingCode(): String?
    fun startPairing(): Boolean
    fun cancelPairing()
    fun dismissPairing()

    /** Throws [TrustException] when trust cannot be read. */
    suspend fun devices(): List<PeerSummary>
    suspend fun remove(peerId: String): RemoveOutcome
    suspend fun reset(): Boolean
}

/** A coordinator without a running transport has no session to close or ask. */
internal object NoPeerSessions : PeerSessions {
    override fun hasOpenSession(peerId: String) = false
    override suspend fun closePeer(peerIdHex: String) = Unit
    override suspend fun closeAll() = Unit
    override suspend fun requestRemoval(peerIdHex: String) = RemovalResult.KEPT_NOT_CONNECTED
    override fun beginReset() = Unit
    override fun endReset(completed: Boolean?) = Unit
}

/** The coordinator for the time sharing is off: the same order of operations, no sessions. */
internal fun offlinePeers(context: Context, scope: CoroutineScope): PeerOperations = PeerRevocationCoordinator(
    createAndroidTrustRepository(
        context,
        ActivationVerifier { _, _, _ -> false },
        onStoreFailure = { SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED) },
    ),
    NoPeerSessions,
    scope,
    onStatus = SharingState::updateTrustStatus,
)

/**
 * Joins the running service ([SharingRuntime]) with an offline coordinator. Trust-changing work runs
 * in the application scope, so a screen that goes away cannot stop it halfway. So does a read.
 */
internal class AndroidDesktopSharing(
    private val context: Context,
    private val scope: CoroutineScope,
    private val offline: (() -> PeerOperations)? = null,
) : DesktopSharing {
    // Not a constructor default: lint crashes on one that reads the other constructor properties.
    private val offlineOwner by lazy { offline?.invoke() ?: offlinePeers(context, scope) }

    /** Set while a reset runs and after one failed; a successful read must not clear the status then. */
    @Volatile private var resetFailed = false

    @Volatile private var cancelling: Job? = null

    init {
        SharingState.load(context)
    }

    override val enabled get() = SharingState.enabled
    override val availability get() = SharingState.availability
    override val trustStatus get() = SharingState.trustStatus
    override val deviceRefused get() = SharingState.deviceRefused
    override val changes get() = SharingRuntime.changes

    override fun start() {
        val unavailable = SharingState.prerequisite(context)
        if (unavailable != null) {
            SharingState.update(unavailable)
            return
        }
        try {
            // Visible action starts a normal service, which immediately promotes itself.
            // A failed prerequisite can then stop safely without an outstanding fgRequired start.
            context.startService(Intent(context, SharingService::class.java))
        } catch (_: IllegalStateException) {
            SharingState.update(SharingAvailability.Failed)
        } catch (_: SecurityException) {
            SharingState.update(SharingAvailability.PermissionRequired)
        }
    }

    override fun stop() {
        val state = availability.value
        if (state == SharingAvailability.Starting || state == SharingAvailability.Advertising) {
            context.startService(Intent(context, SharingService::class.java).setAction(SharingService.STOP))
        } else {
            SharingState.setEnabled(context, false)
            SharingState.update(SharingAvailability.Disabled)
        }
    }

    override fun recheck() = SharingState.recheck(context)

    override fun pairing(): PairingPhase = SharingRuntime.live.value?.pairing?.phase() ?: PairingPhase.Idle

    override fun pairingCode(): String? = SharingRuntime.live.value?.pairing?.code()

    override fun startPairing(): Boolean {
        val live = SharingRuntime.live.value ?: return false
        if (cancelling?.isActive == true) return false
        return live.pairing.start().also { SharingRuntime.changed() }
    }

    override fun cancelPairing() {
        val live = SharingRuntime.live.value ?: return
        live.pairing.cancel()
        cancelling = live.cancelPairing()
        SharingRuntime.changed()
    }

    override fun dismissPairing() {
        SharingRuntime.live.value?.pairing?.dismiss()
        SharingRuntime.changed()
    }

    // The first read creates the identity key and its row; one cancelled between them would leave
    // trust unreadable, so the read runs in the application scope like the changes do.
    override suspend fun devices(): List<PeerSummary> = scope.async { runCatching { readDevices() } }.await().getOrThrow()

    private suspend fun readDevices(): List<PeerSummary> {
        val owner = SharingRuntime.live.value?.peers ?: offlineOwner
        val failuresBefore = SharingState.trustFailures
        val peers = try {
            owner.peers()
        } catch (failure: TrustException) {
            // Each repository reports once per episode, so the read says it again.
            SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)
            throw failure
        }
        if (!resetFailed) SharingState.trustWasRead(failuresBefore)
        return peers
    }

    override suspend fun remove(peerId: String): RemoveOutcome = onOwner(
        combine = { previous, last ->
            val answeredBefore = previous == RemoveOutcome.REMOVED_BOTH && last != RemoveOutcome.FAILED
            if (answeredBefore) previous else last
        },
        publish = { SharingRuntime.changed() },
    ) { owner ->
        try {
            val answer = owner.removeMutually(peerId)
            owner.revoke(peerId)
            if (answer == RemovalResult.REMOVED) RemoveOutcome.REMOVED_BOTH else RemoveOutcome.REMOVED_HERE
        } catch (_: TrustException) {
            RemoveOutcome.FAILED
        }
    }

    override suspend fun reset(): Boolean {
        resetFailed = true
        return onOwner(
            combine = { _, last -> last },
            publish = { completed ->
                resetFailed = !completed
                SharingRuntime.changed()
            },
        ) { owner ->
            try {
                owner.reset()
                true
            } catch (_: TrustException) {
                false
            } finally {
                SharingRuntime.resetEnded()
            }
        }
    }

    /**
     * Runs [block] on the running service, or on the offline coordinator. When another service owns
     * trust by the end, the operation runs once more on it; both operations are idempotent.
     * [publish] runs in the application scope too: a caller that goes away must not lose it.
     */
    private suspend fun <T> onOwner(
        combine: (previous: T, last: T) -> T,
        publish: (T) -> Unit,
        block: suspend (PeerOperations) -> T,
    ): T = scope.async {
        var used = SharingRuntime.live.value
        var result = block(used?.peers ?: offlineOwner)
        var now = SharingRuntime.live.value
        while (now != null && now !== used) {
            used = now
            result = combine(result, block(now.peers))
            now = SharingRuntime.live.value
        }
        publish(result)
        result
    }.await()
}
