package me.nagaev.veles.sharing

import android.Manifest
import android.app.Application
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.nagaev.veles.pairing.PairingWindow
import me.nagaev.veles.trust.PeerOperations
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustException
import me.nagaev.veles.trust.TrustState
import me.nagaev.veles.trust.TrustStatus
import me.nagaev.veles.trust.TrustStoreException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DesktopSharingTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val offline = FakePeers()
    private var offlineCreated = 0

    private fun TestScope.sharing(scope: CoroutineScope = backgroundScope) = AndroidDesktopSharing(app, scope) {
        offlineCreated += 1
        offline
    }

    @After fun reset() {
        SharingRuntime.detach()
        SharingState.bind(app) {}
        SharingState.setEnabled(app, false)
        SharingState.update(SharingAvailability.Disabled)
        SharingState.updateTrustStatus(TrustStatus.OK)
    }

    private fun attach(peers: PeerOperations = FakePeers(), cancel: () -> Job = { Job().apply { complete() } }): PairingControl {
        val control = PairingControl(PairingWindow({ 0L }), { 0L }) {}
        SharingRuntime.attach(SharingRuntime.Live(peers, control, cancel))
        return control
    }

    private class FakePeers : PeerOperations {
        val calls = mutableListOf<String>()
        var list = listOf(peer("aa"))
        var removal = RemovalResult.KEPT_NOT_CONNECTED
        var failure: TrustException? = null
        var gate: CompletableDeferred<Unit>? = null
        var onReset: suspend () -> Unit = {}
        var readGate: CompletableDeferred<Unit>? = null
        var reads = 0

        override suspend fun peers(): List<PeerSummary> {
            readGate?.await()
            reads += 1
            failure?.let { throw it }
            return list
        }

        override suspend fun revoke(peerId: String) {
            calls += "revoke:$peerId"
            gate?.await()
            failure?.let { throw it }
        }

        override suspend fun removeMutually(peerId: String): RemovalResult {
            calls += "removeMutually:$peerId"
            return removal
        }

        override suspend fun reset() {
            calls += "reset"
            onReset()
            gate?.await()
            failure?.let { throw it }
        }
    }

    @Test fun offlineOwnerListsAndRemoves() = runTest {
        val sharing = sharing()
        assertEquals(offline.list, sharing.devices())
        assertEquals(RemoveOutcome.REMOVED_HERE, sharing.remove("aa"))
        assertEquals(listOf("removeMutually:aa", "revoke:aa"), offline.calls)
    }

    @Test fun liveOwnerIsPreferred() = runTest {
        val live = FakePeers()
        attach(live)
        val sharing = sharing()
        sharing.devices()
        sharing.remove("aa")
        assertEquals(0, offlineCreated)
        assertEquals(listOf("removeMutually:aa", "revoke:aa"), live.calls)
    }

    @Test fun answeredRemovalAlsoRevokesLocally() = runTest {
        offline.removal = RemovalResult.REMOVED
        assertEquals(RemoveOutcome.REMOVED_BOTH, sharing().remove("aa"))
        assertEquals(listOf("removeMutually:aa", "revoke:aa"), offline.calls)
    }

    @Test fun unansweredRemovalIsLocal() = runTest {
        offline.removal = RemovalResult.KEPT_NO_RESPONSE
        assertEquals(RemoveOutcome.REMOVED_HERE, sharing().remove("aa"))
        assertEquals("revoke:aa", offline.calls.last())
    }

    @Test fun failedRemovalIsReported() = runTest {
        offline.failure = TrustStoreException()
        assertEquals(RemoveOutcome.FAILED, sharing().remove("aa"))
    }

    @Test fun ownerThatAppearsMeanwhileGetsTheChange() = runTest {
        val sharing = sharing()
        offline.gate = CompletableDeferred()
        val removal = backgroundScope.launch { sharing.remove("aa") }
        runCurrent()
        val live = FakePeers()
        attach(live)
        offline.gate!!.complete(Unit)
        removal.join()
        assertTrue("revoke:aa" in live.calls)

        SharingRuntime.detach()
        offline.gate = CompletableDeferred()
        val reset = backgroundScope.launch { sharing.reset() }
        runCurrent()
        val later = FakePeers()
        attach(later)
        offline.gate!!.complete(Unit)
        reset.join()
        assertTrue("reset" in later.calls)
    }

    @Test fun resetIsCountedBeforeTheOwnerIsRead() = runTest {
        val sharing = sharing()
        val start = SharingRuntime.resets
        offline.failure = TrustStoreException()
        sharing.reset()
        assertEquals(start + 1, SharingRuntime.resets)

        offline.failure = null
        val live = FakePeers()
        var seenByLive = -1L
        live.onReset = { seenByLive = SharingRuntime.resets }
        offline.onReset = { attach(live) }
        sharing.reset()
        assertEquals(start + 2, seenByLive)
        assertEquals(start + 3, SharingRuntime.resets)

        SharingRuntime.detach()
        attach(FakePeers())
        sharing.reset()
        assertEquals(start + 4, SharingRuntime.resets)
    }

    private fun TestScope.acrossOwners(
        first: FakePeers,
        second: FakePeers,
        action: suspend (AndroidDesktopSharing) -> Any,
    ): Any {
        val sharing = AndroidDesktopSharing(app, backgroundScope) { first }
        SharingRuntime.detach()
        first.gate = CompletableDeferred()
        var result: Any? = null
        val job = backgroundScope.launch { result = action(sharing) }
        runCurrent()
        attach(second)
        first.gate!!.complete(Unit)
        runCurrent()
        assertTrue(job.isCompleted)
        return result!!
    }

    @Test fun lastRunDecides() = runTest {
        val failing = { FakePeers().apply { failure = TrustStoreException() } }
        assertEquals(true, acrossOwners(failing(), FakePeers()) { it.reset() })
        assertEquals(false, acrossOwners(FakePeers(), failing()) { it.reset() })
        assertEquals(RemoveOutcome.REMOVED_HERE, acrossOwners(failing(), FakePeers()) { it.remove("aa") })
        assertEquals(RemoveOutcome.FAILED, acrossOwners(FakePeers(), failing()) { it.remove("aa") })
        val answered = FakePeers().apply { removal = RemovalResult.REMOVED }
        assertEquals(RemoveOutcome.REMOVED_BOTH, acrossOwners(answered, FakePeers()) { it.remove("aa") })
    }

    @Test fun resetAfterAFailedFirstRunAllowsALaterReadToClear() = runTest {
        val first = FakePeers().apply { failure = TrustStoreException() }
        val second = FakePeers()
        val sharing = AndroidDesktopSharing(app, backgroundScope) { first }
        first.gate = CompletableDeferred()
        var ok = false
        val job = backgroundScope.launch { ok = sharing.reset() }
        runCurrent()
        attach(second)
        first.gate!!.complete(Unit)
        job.join()
        assertTrue(ok)
        SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)
        sharing.devices()
        assertEquals(TrustStatus.OK, SharingState.trustStatus.value)
    }

    @Test fun successfulReadClearsTheStatus() = runTest {
        val sharing = sharing()
        SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)
        sharing.devices()
        assertEquals(TrustStatus.OK, SharingState.trustStatus.value)

        offline.failure = TrustStoreException()
        runCatching { sharing.devices() }
        assertEquals(TrustStatus.RE_PAIR_REQUIRED, SharingState.trustStatus.value)
        runCatching { sharing.devices() }
        assertEquals(TrustStatus.RE_PAIR_REQUIRED, SharingState.trustStatus.value)

        offline.failure = null
        offline.readGate = CompletableDeferred()
        val read = backgroundScope.launch { sharing.devices() }
        runCurrent()
        SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)
        offline.readGate!!.complete(Unit)
        read.join()
        assertEquals(TrustStatus.RE_PAIR_REQUIRED, SharingState.trustStatus.value)
    }

    @Test fun failedResetKeepsTheStatus() = runTest {
        val sharing = sharing()
        offline.onReset = {
            SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)
            offline.failure = null
            sharing.devices()
            assertEquals(TrustStatus.RE_PAIR_REQUIRED, SharingState.trustStatus.value)
            offline.failure = TrustStoreException()
        }
        assertFalse(sharing.reset())
        offline.failure = null
        sharing.devices()
        assertEquals(TrustStatus.RE_PAIR_REQUIRED, SharingState.trustStatus.value)

        offline.onReset = { SharingState.updateTrustStatus(TrustStatus.OK) }
        assertTrue(sharing.reset())
        assertEquals(TrustStatus.OK, SharingState.trustStatus.value)
        sharing.devices()
        assertEquals(TrustStatus.OK, SharingState.trustStatus.value)
    }

    @Test fun ownerThatLeavesMeanwhile() = runTest {
        val live = FakePeers().apply { gate = CompletableDeferred() }
        attach(live)
        val sharing = sharing()
        val removal = backgroundScope.launch { sharing.remove("aa") }
        runCurrent()
        SharingRuntime.detach()
        live.gate!!.complete(Unit)
        removal.join()
        assertEquals(0, offlineCreated)
    }

    @Test fun cancelledCallerDoesNotStopTheRemoval() = runTest {
        val sharing = sharing()
        offline.gate = CompletableDeferred()
        var finished = false
        offline.removal = RemovalResult.KEPT_NOT_CONNECTED
        val caller = backgroundScope.launch {
            sharing.remove("aa")
            finished = true
        }
        runCurrent()
        caller.cancel()
        offline.gate!!.complete(Unit)
        runCurrent()
        assertFalse(finished)
        assertTrue("revoke:aa" in offline.calls)
    }

    @Test fun cancelledResetCallerDoesNotLatchTheFailure() = runTest {
        val sharing = sharing()
        offline.gate = CompletableDeferred()
        val caller = backgroundScope.launch { sharing.reset() }
        runCurrent()
        caller.cancel()
        offline.gate!!.complete(Unit)
        runCurrent()
        SharingState.updateTrustStatus(TrustStatus.RE_PAIR_REQUIRED)
        sharing.devices()
        assertEquals(TrustStatus.OK, SharingState.trustStatus.value)
    }

    @Test fun cancelledCallerStillPublishesTheChange() = runTest {
        val sharing = sharing()
        offline.gate = CompletableDeferred()
        val caller = backgroundScope.launch { sharing.remove("aa") }
        runCurrent()
        caller.cancel()
        val before = sharing.changes.value
        offline.gate!!.complete(Unit)
        runCurrent()
        assertTrue(sharing.changes.value > before)
    }

    @Test fun cancelledCallerDoesNotStopTheRead() = runTest {
        offline.readGate = CompletableDeferred()
        val sharing = sharing()
        val caller = launch { sharing.devices() }
        runCurrent()
        caller.cancel()
        offline.readGate!!.complete(Unit)
        runCurrent()
        assertEquals(1, offline.reads)
    }

    @Test fun resetReportsFailure() = runTest {
        val sharing = sharing()
        offline.failure = TrustStoreException()
        assertFalse(sharing.reset())
        offline.failure = null
        assertTrue(sharing.reset())
    }

    @Test fun pairingWithoutService() = runTest {
        val sharing = sharing()
        assertEquals(PairingPhase.Idle, sharing.pairing())
        assertNull(sharing.pairingCode())
        assertFalse(sharing.startPairing())
        sharing.cancelPairing()
        sharing.dismissPairing()
    }

    @Test fun cancelPairingEndsWindowAndEnrollment() = runTest {
        var cancels = 0
        attach(cancel = {
            cancels += 1
            Job().apply { complete() }
        })
        val sharing = sharing()
        assertTrue(sharing.startPairing())
        sharing.cancelPairing()
        assertEquals(PairingPhase.Idle, sharing.pairing())
        assertEquals(1, cancels)
    }

    @Test fun startIsRefusedWhileACancelRuns() = runTest {
        val running = Job()
        val control = attach(cancel = { running })
        val sharing = sharing()
        sharing.cancelPairing()
        assertFalse(sharing.startPairing())
        assertEquals(PairingPhase.Idle, control.phase())
        running.complete()
        assertTrue(sharing.startPairing())
    }

    @Test fun changesGrowOnAttachDetachAndStartPairing() = runTest {
        val sharing = sharing()
        var last = sharing.changes.value
        fun grew() {
            assertTrue(sharing.changes.value > last)
            last = sharing.changes.value
        }
        attach()
        grew()
        sharing.startPairing()
        grew()
        SharingRuntime.detach()
        grew()
    }

    private fun ready() {
        shadowOf(app.packageManager).setSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE, true)
        shadowOf(app).grantPermissions(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE)
        shadowOf(app.getSystemService(BluetoothManager::class.java).adapter).setState(BluetoothAdapter.STATE_ON)
    }

    @Test fun startWithoutPrerequisitePublishesIt() = runTest {
        ready()
        shadowOf(app.getSystemService(BluetoothManager::class.java).adapter).setState(BluetoothAdapter.STATE_OFF)
        val sharing = sharing()
        sharing.start()
        assertEquals(SharingAvailability.BluetoothOff, sharing.availability.value)
        assertFalse(sharing.enabled.value)
        assertNull(shadowOf(app).nextStartedService)
    }

    @Test fun startAndStopReachTheService() = runTest {
        ready()
        val sharing = sharing()
        sharing.start()
        val started = shadowOf(app).nextStartedService
        assertEquals(SharingService::class.java.name, started.component?.className)
        SharingState.update(SharingAvailability.Advertising)
        sharing.stop()
        assertEquals(SharingService.STOP, shadowOf(app).nextStartedService.action)
    }

    @Test fun stopWhileNotRunning() = runTest {
        SharingState.setEnabled(app, true)
        SharingState.update(SharingAvailability.Failed)
        val sharing = sharing()
        sharing.stop()
        assertFalse(sharing.enabled.value)
        assertEquals(SharingAvailability.Disabled, sharing.availability.value)
        assertNull(shadowOf(app).nextStartedService)
    }

    private companion object {
        fun peer(id: String) = PeerSummary(id, "label", "f".repeat(64), 1, TrustState.ACTIVE, 0L, null, false)
    }
}
