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
import me.nagaev.veles.delivery.PhoneStateSource
import me.nagaev.veles.delivery.SystemDeliveryClock
import me.nagaev.veles.otp.handlers.OtpMessageHandler
import me.nagaev.veles.otp.handlers.UserNotifierOtpMessageHandler
import javax.inject.Singleton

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

    @Provides
    fun providePhoneStateSource(source: AndroidPhoneStateSource): PhoneStateSource = source

    @Provides
    fun provideDeliveryClock(): DeliveryClock = SystemDeliveryClock
}
