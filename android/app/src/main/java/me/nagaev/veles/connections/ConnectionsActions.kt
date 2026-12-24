package me.nagaev.veles.connections

import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.trust.PeerSummary

/** What the user can do on the screen; the view model is the implementation. */
@Suppress("TooManyFunctions") // One function per user action of the screen.
internal interface ConnectionsActions {
    fun setEnabled(value: Boolean)
    fun start()
    fun pair()
    fun cancelPairing()
    fun dismissPairing()
    fun showDetails(id: String?)
    fun askRemove(peer: PeerSummary)
    fun askReset()
    fun selectPolicy(policy: DeliveryPolicy)
    fun confirm()
    fun cancelConfirm()
    fun dismissNotice()
}
