package me.nagaev.veles.session

import android.content.Context
import me.nagaev.veles.sharing.PairingEndpoint
import me.nagaev.veles.sharing.SessionHost
import me.nagaev.veles.trust.PeerRevocationCoordinator

/**
 * Release build type of the session extension point: production delivery answers, and there are no
 * debug tools. A record with no handler still fails closed with `app_error` `protocol_violation`.
 */
object BuildSessionExtensions {
    @Suppress("UnusedParameter")
    fun applicationHandler(context: Context, delivery: ApplicationHandler): ApplicationHandler = delivery

    @Suppress("UnusedParameter")
    fun attach(host: SessionHost) = Unit

    /** Release builds schedule no Gate B push, so there is nothing to detach (OTP-12 D5). */
    fun detach() = Unit

    /** Release builds expose no debug peer-management control (OTP-11 D9). */
    @Suppress("UnusedParameter")
    internal fun attachRevocation(coordinator: PeerRevocationCoordinator) = Unit

    internal fun detachRevocation() = Unit

    /** Release builds can never open (or cancel) a pairing window (design D5). */
    @Suppress("UnusedParameter")
    internal fun attachPairing(pairing: PairingEndpoint, onCancel: () -> Unit) = Unit

    /** Release builds have no fingerprint surface. */
    @Suppress("UnusedParameter")
    internal fun publishPairFingerprint(value: String) = Unit

    internal fun detachPairing() = Unit
}
