package me.nagaev.veles.delivery.di

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.delivery.AndroidPhoneStateSource
import me.nagaev.veles.delivery.DeliveringOtpMessageHandler
import me.nagaev.veles.delivery.DeliveryClock
import me.nagaev.veles.delivery.DesktopDeliveryCoordinator
import me.nagaev.veles.delivery.OtpPullHandler
import me.nagaev.veles.delivery.PushFanOut
import me.nagaev.veles.delivery.PhoneStateSource
import me.nagaev.veles.delivery.SystemDeliveryClock
import me.nagaev.veles.otp.handlers.OtpMessageHandler
import me.nagaev.veles.otp.handlers.UserNotifierOtpMessageHandler
import me.nagaev.veles.session.DeliveryRecords
import me.nagaev.veles.session.DeliveryRecordsFactory
import me.nagaev.veles.session.SessionEvents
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

    /** What the transport gets for a paired desktop: the pull handler and the push path. */
    @Provides
    fun provideDeliveryRecords(
        coordinator: DesktopDeliveryCoordinator,
        clock: DeliveryClock,
        log: VelesLog,
    ): DeliveryRecordsFactory {
        val debug: (String) -> Unit = { log.d(TAG, it) }
        return object : DeliveryRecordsFactory {
            override fun create(installationId: () -> ByteArray, scope: CoroutineScope, pushAllowed: () -> Boolean): DeliveryRecords {
                val fanOut = PushFanOut(coordinator, installationId, pushAllowed, clock::elapsedMillis, scope, debug)
                val listener: (String) -> Unit = fanOut::offer
                coordinator.addListener(listener)
                return object : DeliveryRecords, SessionEvents by fanOut {
                    override val handler = OtpPullHandler(installationId, coordinator::recentEvents, fanOut, debug)

                    override fun stop() = coordinator.removeListener(listener)
                }
            }
        }
    }

    @Provides
    fun providePhoneStateSource(source: AndroidPhoneStateSource): PhoneStateSource = source

    @Provides
    fun provideDeliveryClock(): DeliveryClock = SystemDeliveryClock
}

