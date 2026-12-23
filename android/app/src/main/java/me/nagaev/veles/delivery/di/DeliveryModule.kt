package me.nagaev.veles.delivery.di

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.nagaev.veles.delivery.AndroidPhoneStateSource
import me.nagaev.veles.delivery.DeliveryClock
import me.nagaev.veles.delivery.PhoneStateSource
import me.nagaev.veles.delivery.SystemDeliveryClock

@Module
@InstallIn(SingletonComponent::class)
object DeliveryModule {
    @Provides
    fun providePhoneStateSource(source: AndroidPhoneStateSource): PhoneStateSource = source

    @Provides
    fun provideDeliveryClock(): DeliveryClock = SystemDeliveryClock
}
