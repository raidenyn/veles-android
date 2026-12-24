package me.nagaev.veles.delivery.di

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.delivery.AndroidPhoneStateSource
import me.nagaev.veles.delivery.DeliveringOtpMessageHandler
import me.nagaev.veles.delivery.DeliveryClock
import me.nagaev.veles.delivery.DesktopDeliveryCoordinator
import me.nagaev.veles.delivery.OtpPullHandler
import me.nagaev.veles.delivery.PullObserver
import me.nagaev.veles.delivery.PhoneStateSource
import me.nagaev.veles.delivery.SystemDeliveryClock
import me.nagaev.veles.otp.handlers.OtpMessageHandler
import me.nagaev.veles.otp.handlers.UserNotifierOtpMessageHandler
import me.nagaev.veles.session.DeliveryRecordHandlerFactory
import javax.inject.Singleton

private const val TAG = "DesktopDelivery"

@Module
@InstallIn(SingletonComponent::class)
object DeliveryModule {
    /** The handler every matched notification goes to. */
    @Provides
    @Singleton
    fun provideOtpMessageHandler(
        local: UserNotifierOtpMessageHandler,
        desktop: DesktopDeliveryCoordinator,
        log: VelesLog,
    ): OtpMessageHandler = DeliveringOtpMessageHandler(local, desktop, log)

    /** The transport's handler for a paired desktop's pull. */
    @Provides
    fun provideDeliveryRecords(coordinator: DesktopDeliveryCoordinator, log: VelesLog): DeliveryRecordHandlerFactory {
        val debug: (String) -> Unit = { log.d(TAG, it) }
        return object : DeliveryRecordHandlerFactory {
            override fun create(installationId: () -> ByteArray) =
                OtpPullHandler(installationId, coordinator::recentEvents, IgnoredPulls, debug)
        }
    }

    @Provides
    fun providePhoneStateSource(source: AndroidPhoneStateSource): PhoneStateSource = source

    @Provides
    fun provideDeliveryClock(): DeliveryClock = SystemDeliveryClock
}

/** Pushes are not wired yet, so nothing listens to the pull path. */
private object IgnoredPulls : PullObserver {
    override fun acknowledged(sessionId: String, eventId: String) = Unit

    override fun blocked(sessionId: String) = Unit
}
