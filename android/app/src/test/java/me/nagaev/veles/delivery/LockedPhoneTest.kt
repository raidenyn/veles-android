package me.nagaev.veles.delivery

import android.app.Application
import android.app.KeyguardManager
import android.os.PowerManager
import androidx.test.core.app.ApplicationProvider
import dagger.hilt.android.EntryPointAccessors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.nagaev.veles.otp.NotificationListenerEntryPoint
import me.nagaev.veles.session.DeliveryRecordsEntryPoint
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.SessionClass
import me.nagaev.veles.session.SessionContext
import me.nagaev.veles.sharing.SharingState
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.io.File
import java.time.Duration

private typealias Step = Pair<Long, () -> String?>

/**
 * The app's own delivery path on a simulated phone, with the times and results of a recorded run:
 * row `P.locked-default-policy` of the gate evidence, `locked/run.json`.
 *
 * Real: the dependency graph, the event buffer, the delivery policy and the clock that reads it.
 * Simulated: the lock screen, the display and the passing of time.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LockedPhoneTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val scope = CoroutineScope(Job())
    private val incoming by lazy {
        EntryPointAccessors.fromApplication(app, NotificationListenerEntryPoint::class.java).otpMessageHandler()
    }
    private val session by lazy {
        EntryPointAccessors.fromApplication(app, DeliveryRecordsEntryPoint::class.java).deliveryRecords()
            .create({ ByteArray(16) { 1 } }, scope) { true }.handler
            .forSession(SessionContext(ByteArray(8), SessionClass.FULL, "peer", null, 1, null))
    }

    @Before fun share() = SharingState.setEnabled(app, true)

    @After fun stop() {
        SharingState.setEnabled(app, false)
        scope.cancel()
    }

    private fun phone(unlocked: Boolean, interactive: Boolean = true) {
        shadowOf(app.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(!unlocked)
        shadowOf(app.getSystemService(PowerManager::class.java)).turnScreenOn(interactive)
    }

    private fun pull(): String {
        val replies = mutableListOf<Pair<Int, ByteArray>>()
        runBlocking { session.handle(RecordType.PULL_REQUEST.wire, ByteArray(0)) { type, body -> replies += type to body.copyOf() } }
        val (type, body) = replies.single()
        return when {
            type == RecordType.PHONE_POLICY_STATE.wire -> "blocked"
            body.single0() -> "empty"
            else -> "event"
        }
    }

    private fun ByteArray.single0() = size == 1 && this[0] == 0.toByte()

    private fun JSONObject.objects(key: String): List<JSONObject> {
        val list = getJSONArray(key)
        return (0 until list.length()).map(list::getJSONObject)
    }

    private fun recordedSteps(run: JSONObject): List<Step> {
        val states = run.objects("states").map { s ->
            s.getLong("at") to {
                phone(s.getBoolean("unlocked"))
                null
            }
        }
        val arrival = run.getJSONObject("event").getLong("received") to {
            incoming.onOtpMessageReceived(otpMessage())
            null
        }
        val pulls = run.objects("pulls").map { p -> p.getLong("at") to { pull() } }
        return (states + arrival + pulls).sortedBy { it.first }
    }

    /** Runs each step at its recorded time and returns what the pulls answered. */
    private fun replay(start: Long, steps: List<Step>): List<String> {
        var now = start
        return steps.mapNotNull { (at, step) ->
            ShadowSystemClock.advanceBy(Duration.ofMillis(at - now))
            now = at
            step()
        }
    }

    @Test fun `the recorded locked phone gives the recorded answers`() {
        val run = JSONObject(File(System.getProperty("veles.lockedPhoneRun")!!).readText())
        val pulls = run.objects("pulls")
        assertEquals("the record has its pulls", 4, pulls.size)

        val answers = replay(run.getLong("start"), recordedSteps(run))

        assertEquals(pulls.map { it.getString("result") }, answers)
    }

    @Test fun `a code expires while the phone sleeps`() {
        phone(unlocked = true)
        incoming.onOtpMessageReceived(otpMessage())
        ShadowSystemClock.simulateDeepSleep(Duration.ofMinutes(9))
        assertEquals("event", pull())
        ShadowSystemClock.simulateDeepSleep(Duration.ofMinutes(1))
        assertEquals("empty", pull())
    }

    @Test fun `codes that came before the computer are in its first pull`() {
        phone(unlocked = true)
        incoming.onOtpMessageReceived(otpMessage())
        assertEquals("event", pull())
        assertEquals("the code stays for the next computer", "event", pull())
    }
}
