package me.nagaev.veles.system

import org.junit.Test

/**
 * What Android's display and lock screen do to a held code under the default policy: row
 * `P.locked-default-policy` of the gate evidence,
 * `docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/locked/README.md`.
 */
class LockedScreenTest : SharingPhoneTest() {
    @Test fun aCodeWaitsBehindTheLockScreen() {
        phone.shell("locksettings set-disabled false; input keyevent KEYCODE_SLEEP")
        awaitDelivery("blocked policy=unlocked_only interactive=false unlocked=false buffered=1")

        phone.shell("input keyevent KEYCODE_WAKEUP")
        awaitDelivery("blocked policy=unlocked_only interactive=true unlocked=false buffered=1")

        phone.shell("wm dismiss-keyguard")
        awaitDelivery("eligible policy=unlocked_only interactive=true unlocked=true buffered=1")
    }

    private fun awaitDelivery(state: String) {
        phone.awaitTrue("delivery is $state") { state in phone.delivery() }
    }
}
