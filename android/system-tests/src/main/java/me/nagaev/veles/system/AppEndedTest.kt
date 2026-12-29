package me.nagaev.veles.system

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What Android leaves of a sharing app whose process ends. The expected results are those of the rows
 * `P.force-stop`, `P.process-ended-in-session` and `P.permission-revoked-in-session` of the gate
 * evidence, `docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/phone-cases.md`.
 */
class AppEndedTest : SharingPhoneTest() {
    @Test fun forceStopEndsSharingUntilItIsStartedAgain() {
        phone.shell("am force-stop ${phone.app}")

        phone.awaitTrue("the old process is gone") { phone.pid() != process }
        phone.awaitTrue("the app's own notifications are gone") { phone.ownNotifications().isEmpty() }
        assertTrue(statementStays())
        startsOnlyWithATap()
        holdsANewCode()
    }

    @Test fun aCrashedAppSharesAgainInANewProcess() {
        val own = phone.ownNotifications()

        // Without this Android 13 may drop the restart. So the test does not show that an app without the
        // exemption always comes back, or may start its foreground service from the background.
        phone.exemptFromIdleLimits()
        phone.shell("am crash ${phone.app}")

        phone.awaitTrue("sharing runs in a new process") {
            phone.pid().let { it != null && it != process } && phone.sharingRuns()
        }
        assertEquals(own, phone.ownNotifications())
        assertTrue(statementStays())
        holdsANewCode()
    }

    @Test fun aRevokedPermissionEndsSharingUntilItIsGranted() {
        val own = phone.ownNotifications()

        phone.shell("pm revoke ${phone.app} android.permission.BLUETOOTH_CONNECT")

        phone.awaitTrue("the old process is gone") { phone.pid() != process }
        // Android tries to start the service once more; without the permission it ends itself.
        phone.awaitTrue("the restart is over") { !phone.hasSharingService() }
        assertEquals(own, phone.ownNotifications())
        assertTrue(statementStays())
        phone.shell("pm grant ${phone.app} android.permission.BLUETOOTH_CONNECT")
        startsOnlyWithATap()
        holdsANewCode()
    }
}
