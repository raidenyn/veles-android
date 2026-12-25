@file:OptIn(ExperimentalCoroutinesApi::class)

package me.nagaev.veles.delivery

import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.common.LogConfig
import me.nagaev.veles.common.LogSink
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.delivery.di.DeliveryModule
import me.nagaev.veles.otp.handlers.OtpMessage
import me.nagaev.veles.otp.handlers.OtpMessageHandler
import me.nagaev.veles.session.DeliveryRecords
import me.nagaev.veles.session.FakeClock
import me.nagaev.veles.session.PreAuthCodec
import me.nagaev.veles.session.RecordSender
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.Role
import me.nagaev.veles.session.SignatureFrame
import me.nagaev.veles.session.TestClient
import me.nagaev.veles.session.TestIdentity
import me.nagaev.veles.session.TestPeers
import me.nagaev.veles.session.openPhoneRecord
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.sharing.ConnectionGeneration
import me.nagaev.veles.sharing.SessionHost
import me.nagaev.veles.sharing.SessionTransport
import me.nagaev.veles.trust.InstallationTrustRepository
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class DeliveryRecordsTest {
    private val log = VelesLog(
        object : LogSink {
            override fun d(tag: String, msg: String) = Unit
        },
        object : LogConfig {
            override val rawContentEnabled = false
        },
        true,
    )

    private fun TestScope.coordinator(): DesktopDeliveryCoordinator {
        val settings = mockk<SettingsRepository> { coEvery { currentDeliveryPolicy() } returns DeliveryPolicy.ALWAYS }
        return DesktopDeliveryCoordinator(settings, { PhoneState(true, true) }, clock(), backgroundScope, log)
            .also { it.onSharingEnabledChanged(true) }
    }

    private fun TestScope.clock() = object : DeliveryClock {
        override fun elapsedMillis(): Long = testScheduler.currentTime
        override fun epochSeconds(): Long = 1_000
    }

    private fun TestScope.records(
        coordinator: DesktopDeliveryCoordinator,
        scope: CoroutineScope = backgroundScope,
    ): DeliveryRecords {
        val factory = DeliveryModule.provideDeliveryRecords(coordinator, clock(), log)
        return factory.create({ TestPeers.phoneInstallationId }, scope) { true }
    }

    @Test
    fun `offer to acknowledgement`() = runTest {
        val coordinator = coordinator()
        val delivery = records(coordinator)
        val client = TestClient()
        val phone = TestIdentity.generate()
        val sent = mutableListOf<Pair<ByteArray, Long?>>()
        val transport = object : SessionTransport {
            override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean {
                sent += bytes.copyOf() to token
                return true
            }

            override fun close(gen: ConnectionGeneration) = Unit
        }
        val engineClock = FakeClock()
        val trust = mockk<InstallationTrustRepository>(relaxed = true)
        val host = SessionHost(
            backgroundScope,
            transport,
            {
                TestPeers.engine(phone.signer, TestPeers.lookup(TestPeers.record(client)), engineClock, delivery.handler)
            },
            trust,
            { engineClock.now },
            events = delivery,
        )
        val gen = ConnectionGeneration("aa", 1)
        host.onConnected(gen)
        runCurrent()
        host.onRecord(gen, client.helloFrame.copyOf()) { }
        runCurrent()
        client.acceptPhoneHello(
            PreAuthCodec.decode(sent[0].first).second,
            SignatureFrame.decode(PreAuthCodec.decode(sent[1].first).second, Role.PHONE).signature,
        )
        host.onRecord(gen, client.signatureFrame()) { }
        runCurrent()
        val token = requireNotNull(sent.last().second)
        host.onRecord(gen, client.confirmRecord(TestClient.PEER_STATE_ACTIVE)) { }
        runCurrent()
        host.onSendComplete(gen, token, true)
        runCurrent()
        val before = sent.size

        coordinator.onOtpMessageReceived(otpMessage(code = "123456"))
        runCurrent()

        val notice = client.openPhoneRecord(sent[before - 1].first, 1uL)
        assertEquals(RecordType.PHONE_POLICY_STATE.wire, notice.type)
        val push = client.openPhoneRecord(sent.last().first, 2uL)
        assertEquals(RecordType.PUSH_EVENT.wire, push.type)
        val ack = TestPeers.phoneInstallationId + push.body.copyOfRange(16, 32)
        host.onRecord(gen, client.record(RecordType.EVENT_ACK.wire, 1uL, ack)) { }
        runCurrent()
        val settled = sent.size
        advanceTimeBy(60_000)
        runCurrent()

        assertEquals(settled, sent.size)
    }

    @Test
    fun `local path is unchanged`() = runTest {
        val coordinator = coordinator()
        val failing = CoroutineScope(
            backgroundScope.coroutineContext + SupervisorJob() + CoroutineExceptionHandler { _, _ -> },
        )
        records(coordinator, failing).opened("a", RecordSender { error("the send failed") })
        var local = 0
        val notify = object : OtpMessageHandler {
            override fun onOtpMessageReceived(message: OtpMessage) {
                local++
            }
        }
        val handler = DeliveringOtpMessageHandler(notify, coordinator, log)

        handler.onOtpMessageReceived(otpMessage(code = "123456"))
        runCurrent()

        assertEquals(1, local)
    }

    @Test
    fun stop() = runTest {
        val coordinator = coordinator()
        val delivery = records(coordinator)
        val sender = FakeSender()
        delivery.opened("a", sender)
        runCurrent()

        delivery.stop()
        coordinator.onOtpMessageReceived(otpMessage(code = "123456"))
        runCurrent()

        assertTrue(sender.pushed().isEmpty())
    }

    @Test
    fun `the release build never holds pushes back`() {
        val path = "src/release/java/me/nagaev/veles/session/BuildSessionExtensions.kt"
        val source = listOf(File(path), File("app/$path")).first { it.exists() }.readText()

        assertTrue(source.contains("fun pushAllowed(): Boolean = true"))
    }
}
