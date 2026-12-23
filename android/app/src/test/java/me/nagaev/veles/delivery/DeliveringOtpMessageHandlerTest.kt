package me.nagaev.veles.delivery

import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.common.LogConfig
import me.nagaev.veles.common.LogSink
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.otp.handlers.Message
import me.nagaev.veles.otp.handlers.MessageHandlingResult
import me.nagaev.veles.otp.handlers.OtpMessage
import me.nagaev.veles.otp.handlers.OtpMessageHandler
import me.nagaev.veles.otp.handlers.RegexMessageHandler
import me.nagaev.veles.settings.SettingsRepository
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class DeliveringOtpMessageHandlerTest {
    private val lines = mutableListOf<String>()
    private val log = VelesLog(
        object : LogSink {
            override fun d(tag: String, msg: String) {
                lines += "$tag $msg"
            }
        },
        object : LogConfig {
            override val rawContentEnabled = false
        },
        true,
    )
    private val calls = mutableListOf<Pair<String, OtpMessage>>()

    private fun recording(name: String, failure: Exception? = null) = object : OtpMessageHandler {
        override fun onOtpMessageReceived(message: OtpMessage) {
            calls += name to message
            failure?.let { throw it }
        }
    }

    private val failingDesktop = recording("desktop", IllegalStateException("123456"))

    private fun uob(notifier: OtpMessageHandler) = RegexMessageHandler(
        "UOB Thailand",
        """ (\w{4})-(\d{6}) """,
        """of ([A-Z]{3})(\d{1,15}\.\d{1,4}) at""",
        """at (.{1,64}) expiring""",
        notifier,
    )

    private val notification = Message(
        key = "key",
        source = "bank",
        title = "Bank",
        text = "Your OTP is ABCD-123456 for payment of THB100.50 at Test Shop expiring in 5 min",
    )

    @Test fun `local runs before desktop`() {
        val message = otpMessage()

        DeliveringOtpMessageHandler(recording("local"), recording("desktop"), log).onOtpMessageReceived(message)

        assertEquals(listOf("local" to message, "desktop" to message), calls)
    }

    @Test fun `a desktop failure is contained`() {
        val message = otpMessage()

        DeliveringOtpMessageHandler(recording("local"), failingDesktop, log).onOtpMessageReceived(message)

        assertEquals("local" to message, calls.first())
        val line = lines.single()
        assertTrue(line, "IllegalStateException" in line)
        assertTrue(line, "123456" !in line)
    }

    @Test fun `a local failure propagates as before`() {
        val failure = IllegalStateException("local")
        val handler = DeliveringOtpMessageHandler(recording("local", failure), recording("desktop"), log)

        val thrown = runCatching { handler.onOtpMessageReceived(otpMessage()) }.exceptionOrNull()

        assertSame(failure, thrown)
        assertEquals(listOf("local"), calls.map { it.first })
    }

    @Test fun `a matched notification is accepted when desktop fails`() {
        val result = uob(DeliveringOtpMessageHandler(recording("local"), failingDesktop, log))
            .onMessageReceived(notification)

        assertEquals(MessageHandlingResult.Status.ACCEPTED, result.status)
        assertEquals(calls.first().second, result.otpMessage)
    }

    @Test fun `a matched notification reaches the buffer`() = runTest {
        val settings = mockk<SettingsRepository> {
            coEvery { currentDeliveryPolicy() } returns DeliveryPolicy.ALWAYS
        }
        val coordinator = DesktopDeliveryCoordinator(
            settings,
            { PhoneState(interactive = false, unlocked = false) },
            FakeClock(),
            backgroundScope,
            log,
        )
        coordinator.onSharingEnabledChanged(true)

        uob(DeliveringOtpMessageHandler(recording("local"), coordinator, log)).onMessageReceived(notification)

        val content = (coordinator.recentEvents() as DeliveryDecision.Eligible).events.single().event.content
        assertEquals("123456", content.code)
        assertEquals("Test Shop", content.merchant)
    }
}
