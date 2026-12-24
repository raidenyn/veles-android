package me.nagaev.veles.session

import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope

/** Runs [records] inside the session's own step and seals what it returns at once. */
fun interface RecordSender {
    /** False when nothing reached the transport. */
    suspend fun send(records: suspend () -> List<UnpromptedApplication>): Boolean
}

/** What happens to authenticated sessions; [sessionId] is the session id prefix in hex. */
interface SessionEvents {
    /** A full session is open. Must not suspend or block. */
    fun opened(sessionId: String, sender: RecordSender) = Unit

    /** Any authenticated session ended. Must not suspend or block. */
    fun closed(sessionId: String) = Unit

    /** Returns when no push of the session is unanswered. */
    suspend fun settled(sessionId: String) = Unit
}

/**
 * What the transport needs from protected delivery: the handler for the pull records and the session
 * callbacks that push. The delivery package implements it, so no transport file names OTP code.
 */
interface DeliveryRecords : SessionEvents {
    val handler: ApplicationHandler

    /** Ends the listening for new events; the caller cancels the scope. */
    fun stop()
}

interface DeliveryRecordsFactory {
    fun create(installationId: () -> ByteArray, scope: CoroutineScope, pushAllowed: () -> Boolean): DeliveryRecords
}

@EntryPoint
@InstallIn(SingletonComponent::class)
interface DeliveryRecordsEntryPoint {
    fun deliveryRecords(): DeliveryRecordsFactory
}
