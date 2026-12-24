package me.nagaev.veles.session

import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/**
 * What the transport needs from protected delivery: a handler for the pull records. The delivery
 * package implements it, so no transport file names OTP code.
 */
interface DeliveryRecordHandlerFactory {
    fun create(installationId: () -> ByteArray): ApplicationHandler
}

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

@EntryPoint
@InstallIn(SingletonComponent::class)
interface DeliveryRecordsEntryPoint {
    fun deliveryRecords(): DeliveryRecordHandlerFactory
}
