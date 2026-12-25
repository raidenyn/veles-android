package me.nagaev.veles.session.loopback

import androidx.datastore.core.DataStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.nagaev.veles.common.LogConfig
import me.nagaev.veles.common.LogSink
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.delivery.DeliveryClock
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.delivery.DesktopDeliveryCoordinator
import me.nagaev.veles.delivery.OtpPullHandler
import me.nagaev.veles.delivery.PhoneState
import me.nagaev.veles.delivery.PushFanOut
import me.nagaev.veles.otp.handlers.Money
import me.nagaev.veles.otp.handlers.Otp
import me.nagaev.veles.otp.handlers.OtpMessage
import me.nagaev.veles.session.LocalRecordState
import me.nagaev.veles.session.PeerLookup
import me.nagaev.veles.session.PeerRecord
import me.nagaev.veles.session.PhoneSessionEngine
import me.nagaev.veles.session.RecordSender
import me.nagaev.veles.session.SessionClass
import me.nagaev.veles.session.SessionEffect
import me.nagaev.veles.session.SessionReject
import me.nagaev.veles.settings.SettingsRepository
import me.nagaev.veles.settings.proto.VelesSettings
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.math.BigDecimal
import java.security.SecureRandom
import kotlin.system.exitProcess

/**
 * Test-only delivery loopback main: the real [DesktopDeliveryCoordinator], [OtpPullHandler] and
 * [PushFanOut] behind the real [PhoneSessionEngine], with the shared loopback's frame protocol
 * (see `PhoneLoopbackMain`). The commands change what the phone holds and may send:
 *
 * - `offer <code>` — a matched OTP notification, `Test Shop`, THB 100.50
 * - `policy <unlocked_only|display_on|always>` and `phone <interactive> <unlocked>`
 * - `advance <seconds>` — the coordinator's manual clock, which also times the retransmissions;
 *   the session clock stays at zero
 * - `sharing <on|off>` — off also ends the open session, as the service does
 * - `forget-peer` — removes the only trust record
 * - `new-session` — the next inbound frame starts a new session
 *
 * Each command answers with one stderr line `delivery: ok <command name>`.
 */
fun main(args: Array<String>) {
    if (args.size != 1) {
        System.err.println("usage: DeliveryLoopbackMainKt <seed>")
        exitProcess(2)
    }
    val seed = args[0]
    val phone = LoopbackIdentity.derive("Veles loopback phone identity v1", "Veles loopback phone installation v1", seed)
    val client = LoopbackIdentity.derive("Veles loopback client identity v1", "Veles loopback client installation v1", seed)
    val input = DataInputStream(BufferedInputStream(System.`in`))
    val output = LoopbackOutput(DataOutputStream(BufferedOutputStream(System.out)))
    DeliveryLoopback(phone, client, input, output).run()
}

private const val FRAME_BYTES = 0
private const val FRAME_COMMAND = 1
private const val NONCE_SIZE = 16
private const val SECOND_MILLIS = 1_000L
private const val EPOCH_SECONDS = 1_700_000_000L

private class MemorySettings : DataStore<VelesSettings> {
    override val data = MutableStateFlow(VelesSettings.getDefaultInstance())

    override suspend fun updateData(transform: suspend (t: VelesSettings) -> VelesSettings): VelesSettings {
        data.value = transform(data.value)
        return data.value
    }
}

private class DeliveryLoopback(
    private val phone: LoopbackIdentity,
    client: LoopbackIdentity,
    private val input: DataInputStream,
    private val output: LoopbackOutput,
) {
    @Volatile private var elapsedMillis = 0L
    private var state = PhoneState(interactive = true, unlocked = true)
    private val settings = SettingsRepository(MemorySettings())
    private val clock = object : DeliveryClock {
        override fun elapsedMillis(): Long = this@DeliveryLoopback.elapsedMillis
        override fun epochSeconds(): Long = EPOCH_SECONDS
    }
    private val log = VelesLog(
        object : LogSink {
            override fun d(tag: String, msg: String) = System.err.println("delivery-log: $tag $msg")
        },
        object : LogConfig {
            override val rawContentEnabled = false
        },
        true,
    )
    private val coordinator = DesktopDeliveryCoordinator(
        settings,
        { state },
        clock,
        CoroutineScope(SupervisorJob() + Dispatchers.Default),
        log,
    )
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val delivered: (String) -> Unit = { System.err.println("delivery-log: $it") }
    private val fanOut = PushFanOut(
        coordinator,
        installationId = { phone.installationId.copyOf() },
        allowed = { true },
        clock = clock::elapsedMillis,
        scope = scope,
        log = delivered,
    ).also { coordinator.addListener(it::offer) }
    private val handler = OtpPullHandler(
        installationId = { phone.installationId.copyOf() },
        recent = coordinator::recentEvents,
        observer = fanOut,
        log = delivered,
    )

    /** Guards every engine call and every frame written: pushes come from their own threads. */
    private val engineLock = Mutex()

    /** The one trust record, standing in for an enrolled peer. */
    private var record: PeerRecord? = PeerRecord(
        installationId = client.installationId.copyOf(),
        identityPublicKey = client.publicKey.copyOf(),
        state = LocalRecordState.ACTIVE,
    )
    private var engine: PhoneSessionEngine? = null
    private var currentPrefix: ByteArray? = null

    fun run() = runBlocking {
        coordinator.onSharingEnabledChanged(true)
        // The first signature and engine of a cold JVM take long; neither may count against the
        // client's first hello.
        phone.signer.signDer(ByteArray(1))
        newEngine().teardown()
        while (true) {
            val (kind, payload) = readMessage(input) ?: break
            when (kind) {
                FRAME_BYTES -> {
                    // Created on the first inbound byte, not at process start.
                    engineLock.withLock {
                        val active = engine ?: newEngine().also { engine = it }
                        apply(active, active.onInbound(payload))
                    }
                }
                FRAME_COMMAND -> onCommand(payload.decodeToString().trim().split(' '))
                else -> System.err.println("delivery: unknown kind $kind")
            }
        }
    }

    private suspend fun onCommand(words: List<String>) {
        val name = words.first()
        val argument = words.getOrElse(1) { "" }
        when (name) {
            "offer" -> coordinator.onOtpMessageReceived(
                OtpMessage(Otp(value = argument, id = "LOOP"), Money(BigDecimal("100.50"), "THB"), "Test Shop"),
            )
            "policy" -> settings.setDeliveryPolicy(DeliveryPolicy.valueOf(argument.uppercase()))
            "phone" -> state = PhoneState(interactive = argument.toBoolean(), unlocked = words[2].toBoolean())
            "advance" -> {
                elapsedMillis += argument.toLong() * SECOND_MILLIS
                fanOut.wake()
            }
            "sharing" -> sharing(argument == "on")
            "forget-peer" -> {
                record = null
                endSession()
            }
            "new-session" -> endSession()
            else -> error("unknown command $name")
        }
        System.err.println("delivery: ok $name")
    }

    private suspend fun sharing(enabled: Boolean) {
        coordinator.onSharingEnabledChanged(enabled)
        if (!enabled) endSession()
    }

    private suspend fun endSession() = engineLock.withLock {
        engine?.let {
            it.teardown()
            sessionEnded()
        }
        engine = null
    }

    private fun sessionEnded() {
        currentPrefix?.let { fanOut.closed(it.toHex()) }
        output.closed(currentPrefix)
        currentPrefix = null
    }

    /** As the session host does: the records are built and sealed in the session's own step. */
    private fun sender(active: PhoneSessionEngine) = RecordSender { records ->
        engineLock.withLock {
            if (engine !== active) return@withLock false
            try {
                for (record in records()) apply(active, active.sendApplication(record.type, record.body))
                true
            } catch (_: SessionReject) {
                false
            }
        }
    }

    private fun newEngine(): PhoneSessionEngine = PhoneSessionEngine(
        localInstallationId = phone.installationId,
        signer = phone.signer,
        lookup = PeerLookup { id -> record?.takeIf { it.installationId.contentEquals(id) } },
        // Frozen: real-time deadlines would fail a loaded runner and are unit-tested elsewhere.
        clock = { 0L },
        nonce = { ByteArray(NONCE_SIZE).also { SecureRandom().nextBytes(it) } },
        handler = handler,
    )

    private suspend fun apply(active: PhoneSessionEngine, effects: List<SessionEffect>) {
        for (effect in effects) {
            when (effect) {
                is SessionEffect.Send -> {
                    output.frame(effect.bytes)
                    effect.completionToken?.let { token -> apply(active, active.onSendComplete(token, true)) }
                }
                is SessionEffect.Authenticated -> {
                    currentPrefix = effect.sessionIdPrefix.copyOf()
                    output.authenticated(classCode(effect.sessionClass), effect.sessionIdPrefix)
                    for (record in effect.unprompted) apply(active, active.sendApplication(record.type, record.body))
                    if (effect.sessionClass == SessionClass.FULL) {
                        fanOut.opened(effect.sessionIdPrefix.toHex(), sender(active))
                    }
                }
                is SessionEffect.Deliver -> Unit
                is SessionEffect.Terminated -> System.err.println("delivery: terminated ${effect.reason}")
                SessionEffect.Close -> sessionEnded()
            }
        }
    }
}

private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
