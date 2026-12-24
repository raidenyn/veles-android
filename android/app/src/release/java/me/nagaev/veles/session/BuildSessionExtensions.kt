package me.nagaev.veles.session

import android.content.Context
import me.nagaev.veles.sharing.PairingEndpoint
import me.nagaev.veles.sharing.SessionHost
import me.nagaev.veles.trust.PeerRevocationCoordinator

/**
 * Release build type of the session extension point. OTP-09 ships the stub so that no
 * application record has a handler: every authorized application record fails closed with
 * `app_error` `protocol_violation` until OTP-10 adds the production handler.
 */
object BuildSessionExtensions {
    @Suppress("UnusedParameter")
    fun applicationHandler(context: Context): ApplicationHandler? = null

    @Suppress("UnusedParameter")
    fun attach(host: SessionHost) = Unit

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
