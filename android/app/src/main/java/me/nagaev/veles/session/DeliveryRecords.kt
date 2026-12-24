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

@EntryPoint
@InstallIn(SingletonComponent::class)
interface DeliveryRecordsEntryPoint {
    fun deliveryRecords(): DeliveryRecordHandlerFactory
}
