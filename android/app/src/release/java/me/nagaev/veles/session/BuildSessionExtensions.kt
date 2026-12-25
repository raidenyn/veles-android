package me.nagaev.veles.session

import android.content.Context
import me.nagaev.veles.sharing.ConnectionListener
import me.nagaev.veles.sharing.PairingEndpoint
import me.nagaev.veles.sharing.SessionHost
import me.nagaev.veles.sharing.SessionTransport
import me.nagaev.veles.trust.PeerRevocationCoordinator

/**
 * Release build type of the session extension point: production delivery answers, and there are no
 * debug tools. A record with no handler still fails closed with `app_error` `protocol_violation`.
 */
object BuildSessionExtensions {
    @Suppress("UnusedParameter")
    fun applicationHandler(context: Context, delivery: ApplicationHandler): ApplicationHandler = delivery

    /** Release builds lose no record on purpose. */
    @Suppress("UnusedParameter")
    fun transport(context: Context, next: SessionTransport): SessionTransport = next

    @Suppress("UnusedParameter")
    fun listener(context: Context, next: ConnectionListener): ConnectionListener = next

    @Suppress("UnusedParameter")
    fun attach(host: SessionHost) = Unit

    /** Release builds have no synthetic mode, so real pushes are never held back. */
    fun pushAllowed(): Boolean = true

    /** Release builds schedule no Gate B push, so there is nothing to detach (OTP-12 D5). */
    fun detach() = Unit

    /** Release builds expose no debug peer-management control (OTP-11 D9). */
    @Suppress("UnusedParameter")
    internal fun attachRevocation(coordinator: PeerRevocationCoordinator) = Unit

    internal fun detachRevocation() = Unit

    /**
     * The debug pairing hooks are absent from release builds (design D5); a release build opens a
     * pairing window only from the Connections screen.
     */
    @Suppress("UnusedParameter")
    internal fun attachPairing(pairing: PairingEndpoint, onCancel: () -> Unit) = Unit

    /** The debug fingerprint hook is absent; the Connections screen reads the pairing phase. */
    @Suppress("UnusedParameter")
    internal fun publishPairFingerprint(value: String) = Unit

    internal fun detachPairing() = Unit
}
