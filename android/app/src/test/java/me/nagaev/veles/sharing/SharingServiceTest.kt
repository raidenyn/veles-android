package me.nagaev.veles.sharing

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.permissions.PermissionsActivity
import me.nagaev.veles.trust.ActivationStep
import me.nagaev.veles.trust.InstallationIdentity
import me.nagaev.veles.trust.InstallationTrustRepository
import me.nagaev.veles.trust.PendingPeer
import me.nagaev.veles.trust.TrustEncoding
import me.nagaev.veles.trust.TrustException
import me.nagaev.veles.trust.TrustStatus
import me.nagaev.veles.trust.TrustStoreException
import me.nagaev.veles.trust.TrustedPeer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ServiceController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SharingServiceTest {
    @Test fun storeFailureBeforeTheCoordinatorExistsStillReportsRePairRequired() {
        val statuses = mutableListOf<TrustStatus>()
        val sink = StoreFailureSink { statuses += it }

        // The startup identity read runs before any host or coordinator exists.
        sink()

        assertEquals("the mandated status is reported without a coordinator", listOf(TrustStatus.RE_PAIR_REQUIRED), statuses)
    }

    @Test fun storeFailureIsDelegatedToTheWiredCoordinatorAndReportedAgainAfterDetach() {
        val statuses = mutableListOf<TrustStatus>()
        val sink = StoreFailureSink { statuses += it }
        var failClosed = 0
        sink.attach { failClosed += 1 }

        sink()

        assertEquals("the wired coordinator owns the status and the termination", 1, failClosed)
        assertTrue("the sink does not report a second status", statuses.isEmpty())

        sink.detach()
        sink()

        assertEquals("after shutdown the sink reports the status on its own", listOf(TrustStatus.RE_PAIR_REQUIRED), statuses)
        assertEquals("a detached coordinator is never called", 1, failClosed)
    }

    @Test fun failedRefreshInvalidatesTheCacheAndPropagates() = runTest {
        val trust = RecoveringTrust()
        val identities = LocalIdentity(trust)
        trust.identityValue = "01".repeat(16)
        identities.warm()
        assertEquals("01".repeat(16), TrustEncoding.hex(identities.current()))

        trust.identityFailure = TrustStoreException()
        val failure = try {
            identities.refresh()
            null
        } catch (thrown: TrustException) {
            thrown
        }

        assertTrue("a failed refresh propagates", failure is TrustStoreException)

        // The deleted id is never served again: the next read reloads from the repository.
        trust.identityFailure = null
        trust.identityValue = "02".repeat(16)
        assertEquals("the reloaded identity is not the stale one", "02".repeat(16), TrustEncoding.hex(identities.current()))
    }

    @Test fun aColdCacheThatCannotReloadFailsClosed() = runTest {
        val trust = RecoveringTrust()
        trust.identityFailure = TrustStoreException()
        val identities = LocalIdentity(trust)

        assertArrayEquals("no identity is invented", ByteArray(0), identities.currentOrEmpty())

        trust.identityFailure = null
        trust.identityValue = "03".repeat(16)
        assertEquals("the next read retries the load", "03".repeat(16), TrustEncoding.hex(identities.currentOrEmpty()))
    }

    @Test fun aResetWinsOverAnOlderInFlightReload() = runTest {
        val trust = GatedIdentityTrust()
        trust.identityValue = "01".repeat(16)
        val identities = LocalIdentity(trust)
        identities.warm()
        assertEquals("01".repeat(16), TrustEncoding.hex(identities.current()))

        // A failed refresh leaves an empty cache; the next generation starts a gated reload.
        trust.identityFailure = TrustStoreException()
        runCatching { identities.refresh() }
        trust.identityFailure = null
        trust.gateNextLoad()
        val inFlight = async(Dispatchers.Default) { identities.current() }
        trust.loadEntered.await()

        // The reset publishes its identity while the older load is still suspended.
        trust.identityValue = "03".repeat(16)
        identities.refresh()
        assertEquals("the reset published its identity", "03".repeat(16), TrustEncoding.hex(identities.current()))

        trust.releaseLoad.complete(Unit)
        val served = inFlight.await()

        assertEquals(
            "the superseded load is discarded and the reset's identity is served",
            "03".repeat(16),
            TrustEncoding.hex(served),
        )
        assertEquals("the cache still holds the reset's identity", "03".repeat(16), TrustEncoding.hex(identities.current()))
        assertEquals("warm, the failed refresh, the gated load, the reset and its retry", 5, trust.loads)
    }

    /** A trust repository whose identity read can be gated, fail and recover. */
    private class GatedIdentityTrust : InstallationTrustRepository {
        var identityValue: String = "01".repeat(16)
        var identityFailure: Exception? = null
        var loads = 0
            private set
        private var gateNext = false
        val loadEntered = CompletableDeferred<Unit>()
        val releaseLoad = CompletableDeferred<Unit>()

        fun gateNextLoad() {
            gateNext = true
        }

        override suspend fun identity(): InstallationIdentity {
            loads += 1
            if (gateNext) {
                gateNext = false
                loadEntered.complete(Unit)
                releaseLoad.await()
            }
            identityFailure?.let { throw it }
            return InstallationIdentity(identityValue, "04".repeat(65))
        }

        override suspend fun peers(): List<TrustedPeer> = emptyList()

        override suspend fun activePeers(): List<TrustedPeer> = emptyList()

        override suspend fun addPending(peer: PendingPeer) = error("not used")

        override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) = error("not used")

        override suspend fun revoke(peerId: String) = error("not used")

        override suspend fun beginRevocation(peerId: String) = Unit

        override suspend fun endRevocation(peerId: String) = Unit

        override suspend fun markAuthenticated(peerId: String) = Unit

        override suspend fun resetIdentity() = Unit
    }

    /** A trust repository whose identity read can fail and recover, with one value at a time. */
    private class RecoveringTrust : InstallationTrustRepository {
        var identityValue: String = "01".repeat(16)
        var identityFailure: Exception? = null

        override suspend fun identity(): InstallationIdentity {
            identityFailure?.let { throw it }
            return InstallationIdentity(identityValue, "04".repeat(65))
        }

        override suspend fun peers(): List<TrustedPeer> = emptyList()

        override suspend fun activePeers(): List<TrustedPeer> = emptyList()

        override suspend fun addPending(peer: PendingPeer) = error("not used")

        override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) = error("not used")

        override suspend fun revoke(peerId: String) = error("not used")

        override suspend fun beginRevocation(peerId: String) = Unit

        override suspend fun endRevocation(peerId: String) = Unit

        override suspend fun markAuthenticated(peerId: String) = Unit

        override suspend fun resetIdentity() = Unit
    }

    @Test fun runningServiceIsAttachedAndDetached() {
        singleAdvertisementPhone()
        val service = startedService()
        assertNotNull(SharingRuntime.live.value)

        service.onGattState(SharingAvailability.Failed)

        assertNull(SharingRuntime.live.value)
    }

    @Test fun serviceStopEndsAnOpenWindow() {
        val app = singleAdvertisementPhone()
        val service = startedService()
        val control = SharingRuntime.live.value!!.pairing
        assertTrue(control.start())
        assertNotNull(control.code())

        service.onStartCommand(Intent(app, SharingService::class.java).setAction(SharingService.STOP), 0, 2)

        assertNull(control.code())
    }

    @Test fun screenOnAfterTheDeadlineEndsAWindowThatNothingRead() {
        val app = singleAdvertisementPhone()
        // Never advanced: the coroutine of the deadline does not run, on this or another thread.
        startedService { sessionDispatcher = StandardTestDispatcher() }
        assertTrue(SharingRuntime.live.value!!.pairing.start())
        shadowOf(Looper.getMainLooper()).idle()
        val changes = SharingRuntime.changes.value

        // Only the clock moves, as in deep sleep: the delay of the deadline does not run.
        ShadowSystemClock.advanceBy(Duration.ofSeconds(301))
        app.sendBroadcast(Intent(Intent.ACTION_SCREEN_ON))
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(changes + 1, SharingRuntime.changes.value)
    }

    @Test fun resetDuringStartRefreshesTheIdentity() = runTest {
        val trust = SequencedTrust()
        val identities = LocalIdentity(trust)
        val before = SharingRuntime.resets
        identities.warm()

        identities.refreshAfterReset(before)
        assertEquals("01".repeat(16), TrustEncoding.hex(identities.current()))
        assertEquals("nothing is read again without a reset", 1, trust.loads)

        SharingRuntime.resetEnded()
        identities.refreshAfterReset(before)
        assertEquals("02".repeat(16), TrustEncoding.hex(identities.current()))
    }

    @Test fun aFailedRefreshAfterAResetLeavesTheCacheCold() = runTest {
        val trust = SequencedTrust()
        val identities = LocalIdentity(trust)
        val before = SharingRuntime.resets
        identities.warm()
        SharingRuntime.resetEnded()
        trust.failure = TrustStoreException()

        identities.refreshAfterReset(before)

        assertArrayEquals(ByteArray(0), identities.currentOrEmpty())
    }

    private class SequencedTrust(private val delegate: RecoveringTrust = RecoveringTrust()) : InstallationTrustRepository by delegate {
        var loads = 0
            private set
        var failure: Exception? = null

        override suspend fun identity(): InstallationIdentity {
            failure?.let { throw it }
            loads += 1
            return InstallationIdentity("0$loads".repeat(16), "04".repeat(65))
        }
    }

    @Test fun everyTrustWriteSignalsAChange() = runTest {
        var failing = false
        val writes = object : InstallationTrustRepository by RecoveringTrust() {
            private fun write() {
                if (failing) throw TrustStoreException()
            }

            override suspend fun addPending(peer: PendingPeer) = write()
            override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) = write()
            override suspend fun revoke(peerId: String) = write()
            override suspend fun markAuthenticated(peerId: String) = write()
            override suspend fun resetIdentity() = write()
        }
        var changes = 0
        val trust = ResettingTrust(writes, LocalIdentity(writes)) { changes += 1 }
        val operations: List<suspend () -> Unit> = listOf(
            { trust.addPending(PendingPeer("aa", "bb", "label", 1, "cc")) },
            { trust.confirm("aa", ActivationStep.COMMIT, ByteArray(0)) },
            { trust.revoke("aa") },
            { trust.markAuthenticated("aa") },
            { trust.resetIdentity() },
        )

        operations.forEachIndexed { index, operation ->
            operation()
            assertEquals(index + 1, changes)
        }
        trust.peers()
        trust.identity()
        assertEquals(operations.size, changes)

        failing = true
        operations.forEach { runCatching { it() } }
        assertEquals(operations.size, changes)
    }

    @Test fun notificationOpensConnections() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val intent = shadowOf(sharingNotification(app, 0).contentIntent).savedIntent

        assertEquals(PermissionsActivity.ACTION_OPEN_CONNECTIONS, intent.action)
        assertEquals(PermissionsActivity::class.java.name, intent.component?.className)
        val flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        assertEquals(flags, intent.flags and flags)
    }

    private fun Notification.text() = extras.getCharSequence(Notification.EXTRA_TEXT).toString()

    @Test fun notificationTextHasOnlyTheCount() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        mapOf(0 to "No devices connected", 1 to "1 device connected", 3 to "3 devices connected").forEach { (count, text) ->
            val notification = sharingNotification(app, count)
            assertEquals(text, notification.text())
            assertEquals("Desktop Sharing is on", notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        }
    }

    @Test fun repeatedStartKeepsTheCount() {
        singleAdvertisementPhone()
        val service = startedService()
        service.connected = 1

        service.onStartCommand(null, 0, 2)

        assertEquals("1 device connected", shadowOf(service).lastForegroundNotification.text())
    }

    @Test fun noNotificationAfterStop() {
        val app = singleAdvertisementPhone()
        val service = startedService()
        service.onStartCommand(Intent(app, SharingService::class.java).setAction(SharingService.STOP), 0, 2)

        SharingRuntime.changed()
        shadowOf(Looper.getMainLooper()).idle()

        assertNull(shadowOf(app.getSystemService(NotificationManager::class.java)).getNotification(204))
    }

    @Test fun enabledIntentSurvivesUnavailableRestorationWithoutClaimingAdvertising() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        shadowOf(context.packageManager).setSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE, false)
        SharingState.setEnabled(context, true)
        val controller = Robolectric.buildService(SharingService::class.java).create()
        assertEquals(android.app.Service.START_NOT_STICKY, controller.get().onStartCommand(null, 0, 1))
        SharingState.load(context)
        assertTrue(SharingState.enabled.value)
        assertEquals(SharingAvailability.Unsupported, SharingState.availability.value)
        controller.destroy()
        SharingState.setEnabled(context, false)
    }

    @Test fun destructionNeverClaimsOldAdvertisingIsStillAvailable() {
        val controller = Robolectric.buildService(SharingService::class.java).create()
        SharingState.update(SharingAvailability.Advertising)
        controller.destroy()
        assertEquals(SharingAvailability.Disabled, SharingState.availability.value)
    }

    @Test fun stopClearsEnabledIntentAndAvailability() {
        val controller = Robolectric.buildService(SharingService::class.java).create()
        val service = controller.get()
        service.getSharedPreferences("sharing", Context.MODE_PRIVATE).edit().putBoolean("enabled", true).commit()
        SharingState.update(SharingAvailability.Advertising)
        service.onStartCommand(Intent(service, SharingService::class.java).setAction(SharingService.STOP), 0, 1)
        assertEquals(SharingAvailability.Disabled, SharingState.availability.value)
        assertFalse(service.getSharedPreferences("sharing", Context.MODE_PRIVATE).getBoolean("enabled", true))
        controller.destroy()
    }

    @Test fun `stop reports disabled to the delivery listener`() {
        val controller = Robolectric.buildService(SharingService::class.java).create().also { started += it }
        val service = controller.get()
        val calls = mutableListOf<Boolean>()
        SharingState.setEnabled(service, true)
        SharingState.bind(service) { calls += it }

        service.onStartCommand(Intent(service, SharingService::class.java).setAction(SharingService.STOP), 0, 1)

        assertEquals(listOf(true, false), calls)
    }

    @Test fun `bluetooth loss keeps sharing enabled`() {
        val context = singleAdvertisementPhone()
        val calls = mutableListOf<Boolean>()
        SharingState.bind(context) { calls += it }
        val service = startedService()

        service.onGattState(SharingAvailability.BluetoothOff)

        assertEquals(SharingAvailability.BluetoothOff, SharingState.availability.value)
        assertFalse(calls.toString(), false in calls)
    }

    @Test fun disabledProcessRestorationDoesNotAdvertise() {
        val controller = Robolectric.buildService(SharingService::class.java).create()
        val service = controller.get()
        service.getSharedPreferences("sharing", Context.MODE_PRIVATE).edit().clear().commit()
        SharingState.update(SharingAvailability.Disabled)
        assertEquals(android.app.Service.START_NOT_STICKY, service.onStartCommand(null, 0, 1))
        assertEquals(SharingAvailability.Disabled, SharingState.availability.value)
        controller.destroy()
    }

    @Test fun manifestHasPrivateConnectedDeviceServiceAndNoScanOrLocationPermissions() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val info = context.packageManager.getServiceInfo(android.content.ComponentName(context, SharingService::class.java), 0)
        assertFalse(info.exported)
        assertEquals(android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE, info.foregroundServiceType)
        val permissions = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
            .requestedPermissions.orEmpty().toSet()
        assertTrue("android.permission.BLUETOOTH_ADVERTISE" in permissions)
        assertTrue("android.permission.BLUETOOTH_CONNECT" in permissions)
        assertFalse("android.permission.BLUETOOTH_SCAN" in permissions)
        assertFalse("android.permission.ACCESS_FINE_LOCATION" in permissions)
    }

    private val started = mutableListOf<ServiceController<SharingService>>()

    @After fun resetSharingState() {
        started.forEach { it.destroy() }
        started.clear()
        val context = ApplicationProvider.getApplicationContext<Context>()
        SharingState.update(SharingAvailability.Disabled)
        SharingState.bind(context) {}
        SharingState.setEnabled(context, false)
        SharingState.log = {}
    }

    /** BLE-capable, permitted, enabled adapter that reports no multi-advertisement support. */
    private fun singleAdvertisementPhone(): Application {
        val context = ApplicationProvider.getApplicationContext<Application>()
        val adapter = context.getSystemService(BluetoothManager::class.java).adapter
        shadowOf(context.packageManager).setSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE, true)
        shadowOf(context).grantPermissions(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE)
        shadowOf(adapter).setState(BluetoothAdapter.STATE_ON)
        shadowOf(adapter).setIsMultipleAdvertisementSupported(false)
        SharingState.update(SharingAvailability.Disabled)
        context.getSharedPreferences("sharing", Context.MODE_PRIVATE).edit().putBoolean("enabled", true).commit()
        return context
    }

    private fun startedService(configure: SharingService.() -> Unit = {}): SharingService {
        val controller = Robolectric.buildService(SharingService::class.java).create().also { started += it }
        val service = controller.get().apply(configure)
        assertEquals(android.app.Service.START_STICKY, service.onStartCommand(null, 0, 1))
        return service
    }

    @Test fun singleAdvertisementAdapterStartsTheForegroundService() {
        singleAdvertisementPhone()
        val service = startedService()
        assertEquals(SharingAvailability.Starting, SharingState.availability.value)
        assertNotNull(shadowOf(service).lastForegroundNotification)
        assertFalse(shadowOf(service).isStoppedBySelf)
    }

    @Test fun advertisingFailureStopsServiceAndAFreshStartRetries() {
        singleAdvertisementPhone()
        val failed = startedService()

        failed.onGattState(SharingAvailability.Unsupported)

        assertEquals(SharingAvailability.Unsupported, SharingState.availability.value)
        assertTrue(shadowOf(failed).isStoppedBySelf)
        assertTrue(shadowOf(failed).isForegroundStopped)
        assertNull(shadowOf(failed).lastForegroundNotification)

        val retried = startedService()
        assertEquals(SharingAvailability.Starting, SharingState.availability.value)
        assertNotNull(shadowOf(retried).lastForegroundNotification)

        retried.onGattState(SharingAvailability.Advertising)
        assertEquals(SharingAvailability.Advertising, SharingState.availability.value)
    }

    /** Throws [failure] in a child of the service's session scope and lets the service react. */
    private fun failInSession(service: SharingService, failure: Throwable) {
        val child = service.sessionScope!!.launch { throw failure }
        runBlocking { child.join() }
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun assertEndedAsFailed(service: SharingService) {
        assertEquals(SharingAvailability.Failed, SharingState.availability.value)
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertNull(service.sessionScope)
    }

    @Test fun anUnexpectedFailureEndsSharingAsFailed() {
        singleAdvertisementPhone()
        val service = startedService()
        val lines = mutableListOf<String>()
        SharingState.log = { lines += it }

        failInSession(service, IllegalArgumentException("unexpected"))

        assertEndedAsFailed(service)
        assertEquals("the class only", listOf("Sharing failed: IllegalArgumentException"), lines)
    }

    @Test fun aMissingNativeLibraryEndsSharingAsFailed() {
        singleAdvertisementPhone()
        val service = startedService()

        failInSession(service, UnsatisfiedLinkError("veles_crypto"))

        assertEndedAsFailed(service)
    }

    @Test fun aFailureOfAnOldScopeChangesNothing() {
        singleAdvertisementPhone()
        val service = startedService()
        val old = service.sessionScope!!.coroutineContext
        service.onStartCommand(Intent(service, SharingService::class.java).setAction(SharingService.STOP), 0, 2)
        service.onStartCommand(Intent(service, SharingService::class.java), 0, 3)
        service.onGattState(SharingAvailability.Advertising)

        old[CoroutineExceptionHandler]!!.handleException(old, IllegalStateException("late"))
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(SharingAvailability.Advertising, SharingState.availability.value)
        assertNotNull(service.sessionScope)
    }

    @Test fun bluetoothStateReceiverIsNotExported() {
        val app = singleAdvertisementPhone()
        startedService()
        val wrapper = shadowOf(app).registeredReceivers.single { it.intentFilter.hasAction(BluetoothAdapter.ACTION_STATE_CHANGED) }
        assertEquals(Context.RECEIVER_NOT_EXPORTED, wrapper.flags and (Context.RECEIVER_EXPORTED or Context.RECEIVER_NOT_EXPORTED))
    }

    @Test fun bluetoothOffBroadcastStopsTheService() {
        val app = singleAdvertisementPhone()
        val service = startedService()
        shadowOf(app.getSystemService(BluetoothManager::class.java).adapter).setState(BluetoothAdapter.STATE_OFF)

        app.sendBroadcast(Intent(BluetoothAdapter.ACTION_STATE_CHANGED))
        shadowOf(android.os.Looper.getMainLooper()).idle()

        assertEquals(SharingAvailability.BluetoothOff, SharingState.availability.value)
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertNull(shadowOf(service).lastForegroundNotification)
    }

    /** The stack drops an advertising stop sent while the adapter is still turning off. */
    @Test fun bluetoothTurningOffWaitsForOffBeforeStopping() {
        val app = singleAdvertisementPhone()
        val service = startedService()
        val adapter = shadowOf(app.getSystemService(BluetoothManager::class.java).adapter)
        val turningOff = Intent(BluetoothAdapter.ACTION_STATE_CHANGED)
            .putExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.STATE_TURNING_OFF)

        adapter.setState(BluetoothAdapter.STATE_TURNING_OFF)
        app.sendBroadcast(turningOff)
        shadowOf(android.os.Looper.getMainLooper()).idle()

        assertFalse(shadowOf(service).isStoppedBySelf)

        adapter.setState(BluetoothAdapter.STATE_OFF)
        app.sendBroadcast(Intent(turningOff).putExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.STATE_OFF))
        shadowOf(android.os.Looper.getMainLooper()).idle()

        assertTrue(shadowOf(service).isStoppedBySelf)
        assertEquals(SharingAvailability.BluetoothOff, SharingState.availability.value)
    }

    private fun adapterState(app: Application, state: Int) {
        shadowOf(app.getSystemService(BluetoothManager::class.java).adapter).setState(state)
    }

    private fun broadcastState(app: Application, state: Int) {
        app.sendBroadcast(Intent(BluetoothAdapter.ACTION_STATE_CHANGED).putExtra(BluetoothAdapter.EXTRA_STATE, state))
        shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    @Test fun stopWhileTurningOffFinishesAtOffAsDisabled() {
        val app = singleAdvertisementPhone()
        val service = startedService()
        adapterState(app, BluetoothAdapter.STATE_TURNING_OFF)

        service.onStartCommand(Intent(app, SharingService::class.java).setAction(SharingService.STOP), 0, 2)

        assertFalse(shadowOf(service).isStoppedBySelf)
        assertFalse(app.getSharedPreferences("sharing", Context.MODE_PRIVATE).getBoolean("enabled", true))
        adapterState(app, BluetoothAdapter.STATE_OFF)
        broadcastState(app, BluetoothAdapter.STATE_OFF)
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertEquals(SharingAvailability.Disabled, SharingState.availability.value)
    }

    @Test fun serverFailureWhileTurningOffFinishesAtOffAsBluetoothOff() {
        val app = singleAdvertisementPhone()
        val service = startedService()
        adapterState(app, BluetoothAdapter.STATE_TURNING_OFF)

        service.onGattState(SharingAvailability.Unsupported)

        assertFalse(shadowOf(service).isStoppedBySelf)
        adapterState(app, BluetoothAdapter.STATE_OFF)
        broadcastState(app, BluetoothAdapter.STATE_OFF)
        assertEquals(SharingAvailability.BluetoothOff, SharingState.availability.value)
    }

    @Test fun offBroadcastDeliveredAfterBluetoothIsBackStillEndsTheService() {
        val app = singleAdvertisementPhone()
        val service = startedService()

        broadcastState(app, BluetoothAdapter.STATE_OFF)

        assertTrue(shadowOf(service).isStoppedBySelf)
        assertEquals(SharingAvailability.BluetoothOff, SharingState.availability.value)
    }

    /** What Android does after the process ended: a new service, started without an intent. */
    @Test fun aServiceStartedAgainHasANewSessionHost() {
        singleAdvertisementPhone()
        val old = startedService()
        val oldScope = old.sessionScope!!
        val oldHost = SharingRuntime.live.value!!
        started.removeAt(started.lastIndex).destroy()

        val service = startedService()

        assertFalse("the old sessions are over", oldScope.isActive)
        assertNotSame(oldHost, SharingRuntime.live.value!!)
        assertTrue(service.sessionScope!!.isActive)
    }

    @Test fun aServiceStartedAgainWithoutThePermissionDoesNotShare() {
        val app = singleAdvertisementPhone()
        shadowOf(app).denyPermissions(Manifest.permission.BLUETOOTH_CONNECT)
        val service = Robolectric.buildService(SharingService::class.java).create().also { started += it }.get()

        assertEquals(android.app.Service.START_NOT_STICKY, service.onStartCommand(null, 0, 1))

        assertEquals(SharingAvailability.PermissionRequired, SharingState.availability.value)
        assertNull(SharingRuntime.live.value)
        assertTrue("sharing is still wanted", app.getSharedPreferences("sharing", Context.MODE_PRIVATE).getBoolean("enabled", false))
    }
}
