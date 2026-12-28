package me.nagaev.veles.system

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val APP = "me.nagaev.veles.debug"
private const val SHELL = "com.android.shell"

@RunWith(AndroidJUnit4::class)
class ProbeTest {
    private val phone = Phone(InstrumentationRegistry.getInstrumentation(), APP)
    private lateinit var pid: String

    @Before fun shareAndPost() {
        phone.shell("am force-stop $APP; pm grant $APP android.permission.POST_NOTIFICATIONS; pm grant $APP android.permission.BLUETOOTH_CONNECT; pm grant $APP android.permission.BLUETOOTH_ADVERTISE; cmd notification allow_listener $APP/me.nagaev.veles.otp.NotificationListener; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; cmd notification post -t x x x")
        phone.shell("am start -W -n $APP/me.nagaev.veles.permissions.PermissionsActivity -a me.nagaev.veles.action.OPEN_CONNECTIONS")
        phone.awaitTrue("sharing on") {
            phone.sharingRuns() || run {
                if (!phone.click("Start again") && phone.shows("Turn on sharing first")) phone.click("Share with paired devices")
                false
            }
        }
        phone.awaitTrue("listener") {
            phone.post("dc-first", "For purchase THB250.00 (OTP=111111) at ShopA: Ref-AbCd.")
            "buffered=1" in phone.delivery()
        }
        phone.post("dc-bank", "Your statement is ready")
        assertEquals(1, phone.notifications(APP).size)
        assertTrue(phone.notifications(SHELL).any { it.endsWith("dc-bank") })
        pid = phone.await("pid") { phone.pid() }
    }

    @Test fun forceStop() {
        phone.shell("am force-stop $APP")
        phone.awaitTrue("a new process") { phone.pid() != pid }
        phone.awaitTrue("own notifications gone") { phone.notifications(APP).isEmpty() }
        assertTrue(phone.notifications(SHELL).any { it.endsWith("dc-bank") })
        assertTrue("buffered=0" in phone.delivery())
        assertEquals(false, phone.sharingRuns())
    }

    @Test fun crash() {
        val local = phone.notifications(APP)
        phone.shell("am crash $APP")
        phone.awaitTrue("sharing is back in a new process") { phone.pid().let { it != null && it != pid } && phone.sharingRuns() }
        assertEquals(local, phone.notifications(APP))
        Log.i("probe", phone.delivery())
        assertTrue("buffered=0" in phone.delivery())
    }

    private fun record() = phone.shell("dumpsys activity services $APP").contains("sharing.SharingService")

    private fun open() = phone.shell("am start -W -n $APP/me.nagaev.veles.permissions.PermissionsActivity -a me.nagaev.veles.action.OPEN_CONNECTIONS")

    private fun startAgainByTap() {
        open()
        phone.awaitTrue("Start again is offered") { phone.shows("Start again") }
        assertEquals(false, phone.sharingRuns())
        assertTrue(phone.click("Start again"))
        phone.awaitTrue("sharing runs") { phone.sharingRuns() }
        assertTrue(phone.delivery(), "buffered=0" in phone.delivery())
    }

    @Test fun revoke() {
        phone.shell("pm revoke $APP android.permission.BLUETOOTH_CONNECT")
        phone.awaitTrue("the old process is gone") { phone.pid() != pid }
        Log.i("probe", "record after the end: ${record()} pid ${phone.pid()}")
        val t = android.os.SystemClock.elapsedRealtime()
        phone.awaitTrue("the restart is over") { !record() }
        Log.i("probe", "record gone after ${android.os.SystemClock.elapsedRealtime() - t} ms")
        phone.shell("pm grant $APP android.permission.BLUETOOTH_CONNECT")
        startAgainByTap()
    }

    @Test fun stopped() {
        phone.shell("am force-stop $APP")
        phone.awaitTrue("the old process is gone") { phone.pid() != pid }
        Log.i("probe", "record after force-stop: ${record()}")
        phone.awaitTrue("no service") { !record() }
        startAgainByTap()
    }

    @Test fun lock() {
        phone.shell("locksettings set-disabled false; input keyevent KEYCODE_SLEEP")
        try {
            phone.awaitTrue("display off") { "blocked policy=unlocked_only interactive=false unlocked=false buffered=1" in phone.delivery() }
            phone.shell("input keyevent KEYCODE_WAKEUP")
            phone.awaitTrue("lock screen") { "blocked policy=unlocked_only interactive=true unlocked=false buffered=1" in phone.delivery() }
            phone.shell("wm dismiss-keyguard")
            phone.awaitTrue("unlocked") { "eligible policy=unlocked_only interactive=true unlocked=true buffered=1" in phone.delivery() }
        } finally {
            phone.shell("locksettings set-disabled true")
        }
    }
}
