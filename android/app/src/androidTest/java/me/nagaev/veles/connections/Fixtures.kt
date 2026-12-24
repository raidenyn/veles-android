package me.nagaev.veles.connections

import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustState

internal fun peer(
    id: String,
    label: String = "Chrome on PC",
    connected: Boolean = false,
    type: Int = 1,
    state: TrustState = TrustState.ACTIVE,
) = PeerSummary(id, label, "3d9f07b2c41a" + "0".repeat(52), type, state, 0L, null, connected)

internal class RecordingActions : ConnectionsActions {
    val calls = mutableListOf<String>()

    override fun setEnabled(value: Boolean) {
        calls += "setEnabled:$value"
    }

    override fun start() {
        calls += "start"
    }

    override fun pair() {
        calls += "pair"
    }

    override fun cancelPairing() {
        calls += "cancelPairing"
    }

    override fun dismissPairing() {
        calls += "dismissPairing"
    }

    override fun showDetails(id: String?) {
        calls += "showDetails:$id"
    }

    override fun askRemove(peer: PeerSummary) {
        calls += "askRemove:${peer.installationId}"
    }

    override fun askReset() {
        calls += "askReset"
    }

    override fun selectPolicy(policy: DeliveryPolicy) {
        calls += "selectPolicy:$policy"
    }

    override fun confirm() {
        calls += "confirm"
    }

    override fun cancelConfirm() {
        calls += "cancelConfirm"
    }

    override fun dismissNotice() {
        calls += "dismissNotice"
    }
}
