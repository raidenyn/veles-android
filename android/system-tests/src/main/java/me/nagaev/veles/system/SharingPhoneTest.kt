package me.nagaev.veles.system

import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.rules.TestName
import org.junit.runner.RunWith

private const val DEFAULT_APP = "me.nagaev.veles.debug"
private const val SHARE_SWITCH = "Share with paired devices"
private const val START_AGAIN = "Start again"

/**
 * Each test starts with the installed debug app sharing and holding one code, beside a notification of
 * another app, and puts back the settings of the emulator that it changes. The tests run on emulators
 * only: they stop the app and change its permissions and the lock screen. The app is left sharing, with
 * its permissions and its notification access granted.
 */
@RunWith(AndroidJUnit4::class)
abstract class SharingPhoneTest {
    @get:Rule val testName = TestName()

    internal val phone = Phone(
        InstrumentationRegistry.getInstrumentation(),
        InstrumentationRegistry.getArguments().getString("app", DEFAULT_APP),
    )

    /** The process that shares. */
    protected lateinit var process: String

    private var changed = false
    private lateinit var errorDialogs: String
    private lateinit var lockDisabled: String

    @Before fun sharesAndHoldsACode() {
        assumeTrue("runs on an emulator only", Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish")
        errorDialogs = phone.shell("settings get global hide_error_dialogs").trim()
        lockDisabled = phone.shell("locksettings get-disabled").trim()
        changed = true
        setUpTheApp()
        turnSharingOn()
        awaitTheCode("111111")
        phone.postStatement(testName.methodName)
        // The app posts its own notification after it holds the code.
        phone.awaitTrue("the app's own notification is shown") { phone.ownNotifications().size == 1 }
        phone.awaitTrue("the other notification is shown") { statementStays() }
        process = phone.await("the app's process") { phone.pid() }
    }

    private fun setUpTheApp() {
        val app = phone.app
        // A crash dialog would hold the process until somebody answers it.
        phone.shell("settings put global hide_error_dialogs 1")
        phone.fixMemoryLevel()
        phone.shell("am force-stop $app")
        listOf("POST_NOTIFICATIONS", "BLUETOOTH_CONNECT", "BLUETOOTH_ADVERTISE")
            .forEach { phone.shell("pm grant $app android.permission.$it") }
        phone.shell("cmd notification allow_listener $app/me.nagaev.veles.otp.NotificationListener")
        phone.shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard")
        // Makes the shell's notification channel, so that the first real post is not the first one.
        phone.shell("cmd notification post -t x x x")
    }

    private fun openConnections() {
        phone.shell(
            "am start -W -n ${phone.app}/me.nagaev.veles.permissions.PermissionsActivity " +
                "-a me.nagaev.veles.action.OPEN_CONNECTIONS",
        )
    }

    /**
     * The screen offers "Start again" after an earlier test, else the switch is off. "Start again" can
     * appear between two reads, and then the switch is on: a tap on it would turn sharing off. One tap is
     * enough, and a second one before the screen changed would take it back.
     */
    private fun turnSharingOn() {
        openConnections()
        phone.awaitTrue("sharing is turned on") {
            phone.screen.tap(START_AGAIN) || phone.screen.turnOn(SHARE_SWITCH)
        }
        phone.awaitTrue("sharing runs") { phone.sharingRuns() }
    }

    /** The listener may need a moment after a new process, so the code is posted inside the wait. */
    private fun awaitTheCode(code: String) {
        phone.awaitTrue("one code is held") {
            phone.postCode("code-${testName.methodName}", code)
            "buffered=1" in phone.delivery()
        }
    }

    @After fun putBack() {
        if (!changed) return
        val restore = if (errorDialogs == "null") "delete global hide_error_dialogs" else "put global hide_error_dialogs $errorDialogs"
        phone.shell("settings $restore")
        phone.putBackRestartConditions()
        phone.shell("locksettings set-disabled $lockDisabled")
        phone.shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard")
        phone.shell("pm grant ${phone.app} android.permission.BLUETOOTH_CONNECT")
    }

    protected fun statementStays(): Boolean = phone.hasStatement(testName.methodName)

    /**
     * Android tries to start a sticky service once more after its process ended. Only when the service
     * has no record any more is that attempt over, and then sharing stays off until the person taps.
     */
    protected fun startsOnlyWithATap() {
        phone.awaitTrue("the service is gone") { !phone.hasSharingService() }
        openConnections()
        phone.awaitTrue("\"$START_AGAIN\" is offered") { phone.screen.shows(START_AGAIN) }
        assertFalse("sharing does not come back by itself", phone.sharingRuns())
        assertTrue("the tap is taken", phone.screen.tap(START_AGAIN))
        phone.awaitTrue("sharing runs") { phone.sharingRuns() }
        assertTrue(phone.delivery(), "buffered=0" in phone.delivery())
    }

    /** No code from before is held, and a new one is. */
    protected fun holdsANewCode() {
        assertTrue(phone.delivery(), "buffered=0" in phone.delivery())
        awaitTheCode("222222")
    }
}
