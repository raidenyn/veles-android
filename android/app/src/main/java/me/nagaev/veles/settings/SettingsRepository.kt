package me.nagaev.veles.settings

import androidx.datastore.core.DataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.settings.proto.DeliveryPolicySetting
import me.nagaev.veles.settings.proto.VelesSettings
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SettingsRepository @Inject constructor(
    private val dataStore: DataStore<VelesSettings>,
) {
    private val settings: Flow<VelesSettings> = dataStore.data
        .catch { exception ->
            if (exception is IOException) {
                emit(VelesSettings.getDefaultInstance())
            } else {
                throw exception
            }
        }

    val autoCopyEnabled: Flow<Boolean> = settings.map { it.autoCopyOtp }

    /** The desktop delivery policy; unset, unknown and unreadable all mean `Unlocked only`. */
    val deliveryPolicy: Flow<DeliveryPolicy> = settings.map {
        when (it.deliveryPolicy) {
            DeliveryPolicySetting.DELIVERY_POLICY_DISPLAY_ON -> DeliveryPolicy.DISPLAY_ON
            DeliveryPolicySetting.DELIVERY_POLICY_ALWAYS -> DeliveryPolicy.ALWAYS
            else -> DeliveryPolicy.UNLOCKED_ONLY
        }
    }

    suspend fun isAutoCopyEnabled(): Boolean = autoCopyEnabled.first()

    suspend fun currentDeliveryPolicy(): DeliveryPolicy = deliveryPolicy.first()

    suspend fun setDeliveryPolicy(policy: DeliveryPolicy) {
        val value = when (policy) {
            DeliveryPolicy.UNLOCKED_ONLY -> DeliveryPolicySetting.DELIVERY_POLICY_UNLOCKED_ONLY
            DeliveryPolicy.DISPLAY_ON -> DeliveryPolicySetting.DELIVERY_POLICY_DISPLAY_ON
            DeliveryPolicy.ALWAYS -> DeliveryPolicySetting.DELIVERY_POLICY_ALWAYS
        }
        dataStore.updateData { settings ->
            settings.toBuilder().setDeliveryPolicy(value).build()
        }
    }

    suspend fun setAutoCopyEnabled(enabled: Boolean) {
        dataStore.updateData { settings ->
            settings.toBuilder().setAutoCopyOtp(enabled).build()
        }
    }
}
