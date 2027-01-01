package me.nagaev.veles

import android.app.Application
import dagger.hilt.android.HiltAndroidApp
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.common.deleteRetiredStores
import me.nagaev.veles.delivery.DesktopDeliveryCoordinator
import me.nagaev.veles.sharing.SharingState
import javax.inject.Inject

@HiltAndroidApp
class VelesApplication : Application() {
    @Inject
    lateinit var logger: VelesLog

    @Inject
    lateinit var deliveryCoordinator: DesktopDeliveryCoordinator

    override fun onCreate() {
        super.onCreate()
        deleteRetiredStores(this)
        SharingState.log = { logger.d("VelesSharing", it) }
        SharingState.bind(this, deliveryCoordinator::onSharingEnabledChanged)
        logger.d("VelesApplication", "Veles started")
    }
}
