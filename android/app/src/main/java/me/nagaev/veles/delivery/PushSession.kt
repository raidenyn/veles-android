package me.nagaev.veles.delivery

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import me.nagaev.veles.session.RecordSender
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.UnpromptedApplication

/** How often a worker looks at the clock while a push waits for its acknowledgement. */
private const val WAKE_STEP_MILLIS = 1_000L

/**
 * The pushes of one open session (OTP2-REC-033): a policy notice first, then one unanswered event at
 * a time. Policy, phone state and expiry are read inside the session's own step, directly before the
 * record is encrypted. Only ids are queued, and no log line holds an id or content.
 */
internal class PushSession(
    private val installationId: ByteArray,
    private val sender: RecordSender,
    private val source: PushSource,
    private val allowed: () -> Boolean,
    clock: () -> Long,
    private val log: (String) -> Unit,
) {
    private val queue = PushQueue(clock)
    private val wakes = Channel<Unit>(Channel.CONFLATED)

    /** The encoded policy report the computer saw last; null before the first. */
    @Volatile private var lastNotice: ByteArray? = null

    @Volatile private var closed = false

    suspend fun run() {
        sender.send { guarded { listOfNotNull(noticeFor(source.observe())) } }
        while (!closed) {
            if (queue.giveUp() != null) log("push dropped=unacknowledged")
            val id = queue.due()
            if (id == null) waitForWork() else send(id)
        }
    }

    fun add(id: String) {
        if (!queue.add(id)) log("push skipped=full")
        wake()
    }

    fun acknowledge(id: String) {
        if (queue.settle(id)) log("push acked")
        wake()
    }

    /** The next push is preceded by a new policy notice. */
    fun forgetNotice() {
        lastNotice = null
    }

    suspend fun settled() {
        queue.idle.first { it }
    }

    fun wake() {
        wakes.trySend(Unit)
    }

    fun close() {
        closed = true
        queue.close()
        wake()
    }

    private suspend fun waitForWork() {
        if (queue.idle.value) wakes.receive() else withTimeoutOrNull(WAKE_STEP_MILLIS) { wakes.receive() }
    }

    private suspend fun send(id: String) {
        var withheld = false
        val sent = sender.send { records(id).also { withheld = it.isEmpty() } }
        if (!sent && !withheld) {
            queue.drop(id)
            log("push dropped=unsent")
        }
    }

    /** Runs inside the session's step. Empty when the event is no longer to be sent. */
    private suspend fun records(id: String): List<UnpromptedApplication> {
        if (!allowed()) return dropped(id, "held")
        val decision = guarded { listOf(source.event(id)) }.firstOrNull()
        val event = (decision as? DeliveryDecision.Eligible)?.events?.firstOrNull()
        return when {
            decision == null -> emptyList<UnpromptedApplication>().also { queue.drop(id) }
            decision is DeliveryDecision.Blocked -> dropped(id, "blocked")
            event == null -> dropped(id, "gone")
            else -> push(id, decision, event)
        }
    }

    /** Marks [id] as sent before it returns, so no acknowledgement can arrive first. */
    private fun push(id: String, decision: DeliveryDecision, event: LiveOtpEvent): List<UnpromptedApplication> {
        val notice = noticeFor(decision)
        val sends = queue.sent(id)
        if (sends == 0) return emptyList()
        log(if (sends == 1) "push sent" else "push repeated")
        val push = UnpromptedApplication(RecordType.PUSH_EVENT.wire, OtpRecordCodec.pushEvent(installationId, event))
        return listOfNotNull(notice, push)
    }

    private fun dropped(id: String, reason: String): List<UnpromptedApplication> {
        queue.drop(id)
        log("push dropped=$reason")
        return emptyList()
    }

    /** A report when policy or phone state differ from the last one; null otherwise. */
    private fun noticeFor(decision: DeliveryDecision): UnpromptedApplication? {
        val body = when (decision) {
            DeliveryDecision.Disabled -> return null
            is DeliveryDecision.Blocked -> OtpRecordCodec.policyNotice(decision.policy, decision.state)
            is DeliveryDecision.Eligible -> OtpRecordCodec.policyNotice(decision.policy, decision.state)
        }
        if (lastNotice?.contentEquals(body) == true) return null
        lastNotice = body.copyOf()
        return UnpromptedApplication(RecordType.PHONE_POLICY_STATE.wire, body)
    }

    /** A failed settings read sends nothing and keeps the session; only its class is logged. */
    @Suppress("TooGenericExceptionCaught")
    private suspend fun <T> guarded(read: suspend () -> List<T>): List<T> = try {
        read()
    } catch (cancellation: CancellationException) {
        throw cancellation
    } catch (error: Exception) {
        log("push failed=${error.javaClass.simpleName}")
        emptyList()
    }
}
