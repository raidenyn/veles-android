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

private const val RECORD = "../../docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/locked/run.json"

/** The app's own delivery path on a simulated phone, with the times and results of a recorded run. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LockedPhoneTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val scope = CoroutineScope(Job())
    private val incoming by lazy { EntryPointAccessors.fromApplication(app, NotificationListenerEntryPoint::class.java).otpMessageHandler() }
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

    @Test fun `the recorded locked phone gives the recorded answers`() {
        val run = JSONObject(File(RECORD).readText())
        val event = run.getJSONObject("event").getLong("received")
        val steps = mutableListOf<Pair<Long, () -> String?>>()
        run.getJSONArray("states").let { states ->
            (0 until states.length()).map(states::getJSONObject).forEach { s -> steps += s.getLong("at") to { phone(s.getBoolean("unlocked")); null } }
        }
        steps += event to { incoming.onOtpMessageReceived(otpMessage()); null }
        val pulls = run.getJSONArray("pulls").let { p -> (0 until p.length()).map(p::getJSONObject) }
        pulls.forEach { p -> steps += p.getLong("at") to { pull() } }
        var now = run.getLong("start")
        val answers = steps.sortedBy { it.first }.mapNotNull { (at, step) ->
            ShadowSystemClock.advanceBy(Duration.ofMillis(at - now))
            now = at
            step()
        }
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
