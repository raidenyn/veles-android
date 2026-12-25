package me.nagaev.veles.delivery

import kotlinx.coroutines.CompletableDeferred
import me.nagaev.veles.session.RecordSender
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.UnpromptedApplication

internal val PUSH_INSTALLATION = ByteArray(16) { (it + 1).toByte() }

internal fun pushId(byte: Int): String = "%02x".format(byte).repeat(16)

internal val PUSH_A = pushId(0xaa)
internal val PUSH_B = pushId(0xbb)
internal val PUSH_C = pushId(0xcc)

internal fun liveEvent(id: String, lifetime: Int = 599): LiveOtpEvent {
    val content = OtpEventContent("918273", "Test Shop", 10050uL, 2, "THB")
    return LiveOtpEvent(OtpEvent(id, 7, content), lifetime)
}

/** A source whose policy, state and events the test sets. */
internal class FakeSource : PushSource {
    var policy = DeliveryPolicy.ALWAYS
    var state = PhoneState(interactive = true, unlocked = true)
    var enabled = true
    var blocked = false
    var lifetime = 599
    val gone = mutableSetOf<String>()
    var failure: Exception? = null
    var gate: CompletableDeferred<Unit>? = null

    override suspend fun event(id: String): DeliveryDecision {
        gate?.await()
        failure?.let { throw it }
        return decide(if (id in gone) emptyList() else listOf(liveEvent(id, lifetime)))
    }

    override suspend fun observe(): DeliveryDecision = decide(emptyList())

    private fun decide(events: List<LiveOtpEvent>): DeliveryDecision = when {
        !enabled -> DeliveryDecision.Disabled
        blocked -> DeliveryDecision.Blocked(policy, state)
        else -> DeliveryDecision.Eligible(policy, state, events)
    }
}

/** Runs the builder like the host's session step and keeps copies of what it returned. */
internal class FakeSender(private val onRecords: (List<UnpromptedApplication>) -> Unit = {}) : RecordSender {
    val batches = mutableListOf<List<Pair<Int, ByteArray>>>()
    var refuse = false

    override suspend fun send(records: suspend () -> List<UnpromptedApplication>): Boolean {
        if (refuse) return false
        val built = records()
        if (built.isEmpty()) return false
        batches += built.map { it.type to it.body.copyOf() }
        onRecords(built)
        return true
    }

    val types get() = batches.map { batch -> batch.map { it.first } }

    fun pushed(): List<ByteArray> = batches.flatten().filter { it.first == RecordType.PUSH_EVENT.wire }.map { it.second }

    /** The event id of each push, in hex. */
    fun pushedIds(): List<String> = pushed().map { body -> body.copyOfRange(16, 32).joinToString("") { "%02x".format(it) } }
}
