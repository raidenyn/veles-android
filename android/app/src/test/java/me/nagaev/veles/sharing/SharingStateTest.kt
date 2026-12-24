package me.nagaev.veles.sharing

import android.Manifest
import android.app.Application
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import io.mockk.every
import io.mockk.mockk
import me.nagaev.veles.trust.TrustStatus
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SharingStateTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val adapter: BluetoothAdapter get() = context.getSystemService(BluetoothManager::class.java).adapter

    private fun preferences() = context.getSharedPreferences("sharing", Context.MODE_PRIVATE)

    @After fun resetSharingState() {
        SharingState.bind(context) {}
        SharingState.setEnabled(context, false)
        SharingState.update(SharingAvailability.Disabled)
        SharingState.updateTrustStatus(TrustStatus.OK)
    }

    private fun recheckFrom(enabled: Boolean, published: SharingAvailability, phone: () -> Unit = {}): SharingAvailability {
        ready()
        phone()
        SharingState.setEnabled(context, enabled)
        SharingState.update(published)
        SharingState.recheck(context)
        assertEquals(enabled, SharingState.enabled.value)
        return SharingState.availability.value
    }

    private val adapterOff = { shadowOf(adapter).setState(BluetoothAdapter.STATE_OFF) }

    @Test fun recheckClearsBluetoothOff() {
        listOf(false, true).forEach {
            assertEquals(SharingAvailability.Disabled, recheckFrom(it, SharingAvailability.BluetoothOff))
        }
    }

    @Test fun recheckClearsPermission() {
        assertEquals(SharingAvailability.Disabled, recheckFrom(false, SharingAvailability.PermissionRequired))
    }

    @Test fun recheckReplacesTheProblem() {
        assertEquals(SharingAvailability.BluetoothOff, recheckFrom(false, SharingAvailability.PermissionRequired, adapterOff))
    }

    @Test fun recheckLeavesUnusedSharingAlone() {
        assertEquals(SharingAvailability.Disabled, recheckFrom(false, SharingAvailability.Disabled, adapterOff))
    }

    @Test fun recheckPublishesWhenEnabled() {
        assertEquals(SharingAvailability.BluetoothOff, recheckFrom(true, SharingAvailability.Disabled, adapterOff))
    }

    @Test fun recheckKeepsAttemptResults() {
        listOf(SharingAvailability.Unsupported, SharingAvailability.Failed).forEach {
            assertEquals(it, recheckFrom(true, it))
        }
    }

    @Test fun recheckIgnoresRunning() {
        listOf(SharingAvailability.Starting, SharingAvailability.Advertising).forEach {
            assertEquals(it, recheckFrom(true, it, adapterOff))
        }
    }

    @Test fun readClearsAnOlderFailure() {
        SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)
        val before = SharingState.trustFailures

        SharingState.trustWasRead(before)

        assertEquals(TrustStatus.OK, SharingState.trustStatus.value)
    }

    @Test fun readKeepsANewerFailure() {
        val before = SharingState.trustFailures
        SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)

        SharingState.trustWasRead(before)

        assertEquals(TrustStatus.RE_PAIR_REQUIRED, SharingState.trustStatus.value)
    }

    @Test fun `bind reports the persisted value`() {
        preferences().edit().putBoolean("enabled", true).commit()
        val calls = mutableListOf<Boolean>()

        SharingState.bind(context) { calls += it }

        assertEquals(listOf(true), calls)
        assertEquals(true, SharingState.enabled.value)
    }

    @Test fun `every change is reported in order`() {
        val calls = mutableListOf<Boolean>()
        SharingState.bind(context) { calls += it }

        SharingState.setEnabled(context, true)
        SharingState.setEnabled(context, false)
        SharingState.setEnabled(context, true)

        assertEquals(listOf(false, true, false, true), calls)
    }

    @Test fun `load reports the stored value`() {
        val calls = mutableListOf<Boolean>()
        SharingState.bind(context) { calls += it }
        preferences().edit().putBoolean("enabled", true).commit()

        SharingState.load(context)

        assertEquals(true, calls.last())
    }

    @Test fun `a later bind replaces the listener`() {
        val first = mutableListOf<Boolean>()
        SharingState.bind(context) { first += it }
        SharingState.bind(context) {}

        SharingState.setEnabled(context, true)

        assertEquals(listOf(false), first)
    }

    /** BLE-capable, permitted, enabled, and a controller that reports no multi-advertisement support. */
    private fun ready() {
        shadowOf(context.packageManager).setSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE, true)
        shadowOf(context).grantPermissions(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE)
        shadowOf(adapter).setState(BluetoothAdapter.STATE_ON)
        shadowOf(adapter).setIsMultipleAdvertisementSupported(false)
    }

    @Test fun singleAdvertisementAdapterPasses() {
        ready()
        assertNull(SharingState.prerequisite(context))
    }

    @Test fun missingLeFeatureIsUnsupported() {
        ready()
        shadowOf(context.packageManager).setSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE, false)
        assertEquals(SharingAvailability.Unsupported, SharingState.prerequisite(context))
    }

    @Test fun missingPermissionIsPermissionRequired() {
        ready()
        shadowOf(context).denyPermissions(Manifest.permission.BLUETOOTH_ADVERTISE)
        assertEquals(SharingAvailability.PermissionRequired, SharingState.prerequisite(context))
    }

    @Test fun adapterOffIsBluetoothOff() {
        ready()
        shadowOf(adapter).setState(BluetoothAdapter.STATE_OFF)
        assertEquals(SharingAvailability.BluetoothOff, SharingState.prerequisite(context))
    }

    @Test fun permissionPrecedesBluetoothOff() {
        ready()
        shadowOf(context).denyPermissions(Manifest.permission.BLUETOOTH_CONNECT)
        shadowOf(adapter).setState(BluetoothAdapter.STATE_OFF)
        assertEquals(SharingAvailability.PermissionRequired, SharingState.prerequisite(context))
    }

    @Test fun missingAdapterIsUnsupported() {
        val manager = mockk<BluetoothManager> { every { this@mockk.adapter } returns null }
        assertEquals(SharingAvailability.Unsupported, SharingState.prerequisite(permittedContext(manager)))
    }

    @Test fun refusedAdapterReadIsPermissionRequired() {
        val refusing = mockk<BluetoothAdapter> { every { isEnabled } throws SecurityException("revoked") }
        val manager = mockk<BluetoothManager> { every { this@mockk.adapter } returns refusing }
        assertEquals(SharingAvailability.PermissionRequired, SharingState.prerequisite(permittedContext(manager)))
    }

    /** A context that passes the feature and permission checks and serves [manager]. */
    private fun permittedContext(manager: BluetoothManager): Context {
        val packages = mockk<PackageManager> { every { hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) } returns true }
        return mockk {
            every { packageManager } returns packages
            every { checkPermission(any(), any(), any()) } returns PackageManager.PERMISSION_GRANTED
            every { getSystemService(BluetoothManager::class.java) } returns manager
        }
    }
}
