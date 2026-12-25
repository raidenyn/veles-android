package me.nagaev.veles.delivery

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import me.nagaev.veles.session.RecordSender
import me.nagaev.veles.session.SessionEvents

private const val INSTALLATION_ID_BYTES = 16
private const val OFFER_CAPACITY = 16

/**
 * One [PushSession] per open full session. A new event is offered to the sessions open at that
 * moment; they share only the policy check here, so a slow or dead computer holds back no other.
 */
internal class PushFanOut(
    private val source: PushSource,
    private val installationId: () -> ByteArray,
    private val allowed: () -> Boolean,
    private val clock: () -> Long,
    private val scope: CoroutineScope,
    private val log: (String) -> Unit,
) : SessionEvents,
    PullObserver {
    private class Open(val session: PushSession, val worker: Job)

    private class Offer(val id: String, val targets: List<PushSession>)

    private val lock = Any()
    private val open = LinkedHashMap<String, Open>()
    private val offers = Channel<Offer>(OFFER_CAPACITY)

    init {
        scope.launch { for (offer in offers) route(offer) }
    }

    override fun opened(sessionId: String, sender: RecordSender) {
        val installation = installationId()
        if (installation.size != INSTALLATION_ID_BYTES) return
        val session = PushSession(installation, sender, source, allowed, clock, log)
        synchronized(lock) { open[sessionId] = Open(session, scope.launch { session.run() }) }
    }

    override fun closed(sessionId: String) {
        val gone = synchronized(lock) { open.remove(sessionId) } ?: return
        gone.session.close()
        gone.worker.cancel()
    }

    override suspend fun settled(sessionId: String) {
        session(sessionId)?.settled()
    }

    override fun acknowledged(sessionId: String, eventId: String) {
        session(sessionId)?.acknowledge(eventId)
    }

    override fun blocked(sessionId: String) {
        session(sessionId)?.forgetNotice()
    }

    private fun queue(offer: Offer, decision: DeliveryDecision) {
        when (decision) {
            is DeliveryDecision.Blocked -> log("push skipped=blocked")
            is DeliveryDecision.Eligible -> if (decision.events.isNotEmpty()) offer.targets.forEach { it.add(offer.id) }
            DeliveryDecision.Disabled -> Unit
        }
    }

    /** Never waits: the caller is the notification path. */
    fun offer(id: String) {
        val targets = sessions()
        if (targets.isEmpty()) return
        if (offers.trySend(Offer(id, targets)).isFailure) log("push skipped=busy")
    }

    /** Makes every worker look at the clock now; for tests with a manual clock. */
    fun wake() {
        sessions().forEach { it.wake() }
    }

    private fun session(sessionId: String): PushSession? = synchronized(lock) { open[sessionId]?.session }

    private fun sessions(): List<PushSession> = synchronized(lock) { open.values.map { it.session } }

    @Suppress("TooGenericExceptionCaught") // A failed settings read skips one event and is logged by class.
    private suspend fun route(offer: Offer) {
        if (!allowed()) {
            log("push skipped=held")
            return
        }
        try {
            queue(offer, source.event(offer.id))
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (error: Exception) {
            log("push failed=${error.javaClass.simpleName}")
        }
    }
}
