package me.nagaev.veles.sharing

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.os.Looper
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import io.mockk.verifyOrder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import me.nagaev.veles.session.IdentitySigner
import me.nagaev.veles.session.PeerLookup
import me.nagaev.veles.session.PhoneSessionEngine
import me.nagaev.veles.trust.ActivationStep
import me.nagaev.veles.trust.InstallationIdentity
import me.nagaev.veles.trust.InstallationTrustRepository
import me.nagaev.veles.trust.PendingPeer
import me.nagaev.veles.trust.TrustedPeer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

@Suppress("LargeClass") // One GATT server harness: transport, admission, fragmentation and session adapter.
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SharingGattServerTest {
    private val context = mockk<Context>()
    private val manager = mockk<BluetoothManager>()
    private val adapter = mockk<BluetoothAdapter>()
    private val advertiser = mockk<BluetoothLeAdvertiser>(relaxed = true)
    private val platform = mockk<BluetoothGattServer>(relaxed = true)
    private val callback = slot<BluetoothGattServerCallback>()
    private val service = slot<BluetoothGattService>()
    private val states = mutableListOf<SharingAvailability>()
    private val refusals = mutableListOf<Boolean>()
    private var records = 0
    private var response = byteArrayOf(7)
    private var suppressReply = false
    private val connections = mutableListOf<ConnectionGeneration>()
    private val disconnections = mutableListOf<ConnectionGeneration>()
    private val completions = mutableListOf<Pair<Long, Boolean>>()
    private lateinit var subject: SharingGattServer

    /** Stand-in for the session host: consumes records and answers through the transport. */
    private val listener = object : ConnectionListener {
        override fun onConnected(gen: ConnectionGeneration) {
            connections += gen
        }

        override fun onRecord(gen: ConnectionGeneration, bytes: ByteArray, admission: RecordAdmission) {
            records++
            try {
                if (!suppressReply) subject.send(gen, response.copyOf(), null)
            } finally {
                bytes.fill(0)
                admission.release()
            }
        }

        override fun onDisconnected(gen: ConnectionGeneration) {
            disconnections += gen
        }

        override fun onSendComplete(gen: ConnectionGeneration, token: Long, ok: Boolean) {
            completions += token to ok
        }
    }

    @Before fun setup() {
        every { context.getSystemService(BluetoothManager::class.java) } returns manager
        every { manager.adapter } returns adapter
        every { adapter.bluetoothLeAdvertiser } returns advertiser
        every { manager.openGattServer(context, capture(callback)) } returns platform
        every { platform.addService(capture(service)) } returns true
        subject = start(listener)
    }

    @Suppress("MaxLineLength") // ktlint keeps this expression body on one line.
    private fun start(listener: ConnectionListener): SharingGattServer = SharingGattServer(context, states::add, listener, refusals::add).also { it.start() }

    private fun admission(): RecordAdmission = RecordAdmission { }

    private fun device(id: String): BluetoothDevice = mockk<BluetoothDevice>().also { every { it.address } returns id }
    private fun flush() = shadowOf(Looper.getMainLooper()).idle()

    private fun subscribe(device: BluetoothDevice, mtu: Int = 185) {
        callback.captured.onConnectionStateChange(device, 0, BluetoothProfile.STATE_CONNECTED)
        callback.captured.onMtuChanged(device, mtu)
        flush()
        enableNotifications(device)
    }

    private fun enableNotifications(device: BluetoothDevice) {
        writeNotificationsOn(device)
        flush()
    }

    /** The Binder callback alone: its work stays queued on the main looper. */
    private fun writeNotificationsOn(
        device: BluetoothDevice,
        value: ByteArray = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE,
    ) {
        val descriptor = service.captured.getCharacteristic(SharingGattServer.NOTIFY_UUID)
            .getDescriptor(SharingGattServer.CCCD_UUID)
        callback.captured.onDescriptorWriteRequest(
            device,
            9,
            descriptor,
            false,
            true,
            0,
            value,
        )
    }

    @Test fun inboundEvidenceRecordsReceiptCompletionAndReplyQueue() {
        val telemetry = TransportTelemetry("test", { 1L }, { 2L })
        SyntheticTransportFixture.telemetry = telemetry
        try {
            val peer = device("a")
            subscribe(peer)
            val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
            callback.captured.onCharacteristicWriteRequest(peer, 0, write, false, false, 0, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
            flush()
            val events = telemetry.snapshot().peers.single().events
            assertTrue(events.any { it.kind == "fragment_received" })
            assertTrue(events.any { it.kind == "fragment_processed" && it.label == "complete" })
            assertTrue(events.any { it.kind == "record_complete" && it.sha256 == SyntheticTransportFixture.sha256Hex(byteArrayOf(5)) })
            assertTrue(events.any { it.kind == "reply_queue" && it.label == "accepted" })
        } finally {
            subject.close()
            SyntheticTransportFixture.telemetry = null
        }
    }

    @Test fun aLinkEndIsOnlyWhatAndroidReportsAndEachWriteArrivesOnce() {
        val telemetry = TransportTelemetry("test", { 1L }, { 2L })
        SyntheticTransportFixture.telemetry = telemetry
        try {
            val peer = device("a")
            subscribe(peer)
            val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
            callback.captured.onCharacteristicWriteRequest(peer, 0, write, false, false, 0, ByteArray(600))
            flush()
            assertEquals(1L, telemetry.snapshot().peers.single().arrivals)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
            subject.close()
            assertTrue(telemetry.snapshot().peers.single().linkEnds.isEmpty())
            callback.captured.onConnectionStateChange(peer, 0, BluetoothProfile.STATE_DISCONNECTED)
            assertEquals(1, telemetry.snapshot().peers.single().linkEnds.size)
        } finally {
            subject.close()
            SyntheticTransportFixture.telemetry = null
        }
    }

    @Test fun replyQueueEvidenceNamesPeerByteLimit() {
        val telemetry = TransportTelemetry("test", { 1L }, { 2L })
        SyntheticTransportFixture.telemetry = telemetry
        try {
            response = ByteArray(4096)
            val peer = device("a")
            subscribe(peer)
            val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
            repeat(5) {
                callback.captured.onCharacteristicWriteRequest(
                    peer,
                    0,
                    write,
                    false,
                    false,
                    0,
                    byteArrayOf(0x80.toByte(), (it + 1).toByte(), 0, 1, 5),
                )
                flush()
            }
            val queueEvents = telemetry.snapshot().peers.single().events.filter { it.kind == "reply_queue" }
            assertEquals(listOf("accepted", "accepted", "accepted", "accepted", "peer_byte_limit"), queueEvents.map { it.label })
        } finally {
            subject.close()
            SyntheticTransportFixture.telemetry = null
        }
    }

    @Test fun inboundEvidenceDistinguishesNullReplyAndInvalidOperation() {
        val telemetry = TransportTelemetry("test", { 1L }, { 2L })
        SyntheticTransportFixture.telemetry = telemetry
        try {
            suppressReply = true
            val peer = device("a")
            subscribe(peer)
            val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
            val frame = byteArrayOf(0x80.toByte(), 1, 0, 1, 5)
            callback.captured.onCharacteristicWriteRequest(peer, 0, write, false, false, 0, frame)
            callback.captured.onCharacteristicWriteRequest(peer, 1, write, true, false, 0, frame)
            flush()
            val events = telemetry.snapshot().peers.single().events
            assertTrue("the record reaches the listener exactly once", events.count { it.kind == "record_delegated" } == 1)
            assertTrue(events.none { it.kind == "reply_queue" })
            assertTrue(events.any { it.kind == "fragment_rejected" && it.label == "invalid_operation_or_not_ready" })
        } finally {
            subject.close()
            SyntheticTransportFixture.telemetry = null
        }
    }

    @Test fun refusedAddressesCannotStarveSubscribedClient() {
        val a = device("a")
        subscribe(a)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        repeat(8) {
            callback.captured.onCharacteristicWriteRequest(
                device("refused-$it"),
                0,
                write,
                false,
                false,
                0,
                byteArrayOf(0x80.toByte(), 1, 0, 1, 5),
            )
        }
        callback.captured.onCharacteristicWriteRequest(
            a,
            0,
            write,
            false,
            false,
            0,
            byteArrayOf(0x80.toByte(), 1, 0, 1, 5),
        )
        flush()
        assertEquals(1, records)
        subject.close()
    }

    @Test fun notificationFailureDisconnectsOnlyItsClient() {
        val a = device("a")
        val b = device("b")
        subscribe(a)
        subscribe(b)
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_FAILURE)
        flush()
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onCharacteristicWriteRequest(
            b,
            0,
            write,
            false,
            false,
            0,
            byteArrayOf(0x80.toByte(), 1, 0, 1, 5),
        )
        flush()
        assertEquals(1, records)
        verify { platform.cancelConnection(a) }
        verify(exactly = 0) { platform.cancelConnection(b) }
        subject.close()
    }

    @Test fun closeIgnoresLateServiceAndConnectionCallbacks() {
        subject.close()
        callback.captured.onServiceAdded(BluetoothGatt.GATT_SUCCESS, service.captured)
        callback.captured.onConnectionStateChange(device("late"), 0, BluetoothProfile.STATE_CONNECTED)
        flush()
        verify(exactly = 0) { advertiser.startAdvertising(any(), any(), any()) }
        verify { platform.close() }
        assertEquals(emptyList<SharingAvailability>(), states)
    }

    private fun advertisingCallback(): AdvertiseCallback {
        callback.captured.onServiceAdded(BluetoothGatt.GATT_SUCCESS, service.captured)
        flush()
        val cb = slot<AdvertiseCallback>()
        verify { advertiser.startAdvertising(any(), any(), capture(cb)) }
        return cb.captured
    }

    @Test fun aStackThatThrowsAtOpenFailsInsteadOfCrashing() {
        every { manager.openGattServer(context, any()) } throws IllegalArgumentException("stack")
        states.clear()

        start(listener)

        assertEquals(listOf(SharingAvailability.Failed), states)
    }

    @Test fun aStackThatThrowsAtAddServiceFailsInsteadOfCrashing() {
        every { platform.addService(any()) } throws IllegalArgumentException("stack")
        states.clear()

        start(listener)

        assertEquals(listOf(SharingAvailability.Failed), states)
    }

    @Test fun aStackThatThrowsAtCloseStillCloses() {
        advertisingCallback()
        every { advertiser.stopAdvertising(any<AdvertiseCallback>()) } throws IllegalArgumentException("stack")
        every { platform.clearServices() } throws IllegalArgumentException("stack")
        every { platform.close() } throws IllegalArgumentException("stack")

        subject.close()

        verify { platform.close() }
    }

    @Test fun anUnexpectedStackExceptionFails() {
        every { advertiser.startAdvertising(any(), any(), any()) } throws IllegalArgumentException("stack")

        callback.captured.onServiceAdded(BluetoothGatt.GATT_SUCCESS, service.captured)
        flush()

        assertEquals(listOf(SharingAvailability.Failed), states)
    }

    @Test fun aDeniedStackCallAsksForThePermission() {
        every { advertiser.startAdvertising(any(), any(), any()) } throws SecurityException("denied")

        callback.captured.onServiceAdded(BluetoothGatt.GATT_SUCCESS, service.captured)
        flush()

        assertEquals(listOf(SharingAvailability.PermissionRequired), states)
    }

    @Test fun advertiseFailureStateMapsOnlyFeatureUnsupportedToUnsupported() {
        assertEquals(SharingAvailability.Unsupported, advertiseFailureState(AdvertiseCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED))
        listOf(
            AdvertiseCallback.ADVERTISE_FAILED_DATA_TOO_LARGE,
            AdvertiseCallback.ADVERTISE_FAILED_TOO_MANY_ADVERTISERS,
            AdvertiseCallback.ADVERTISE_FAILED_ALREADY_STARTED,
            AdvertiseCallback.ADVERTISE_FAILED_INTERNAL_ERROR,
            99,
        ).forEach { code -> assertEquals("code $code", SharingAvailability.Failed, advertiseFailureState(code)) }
    }

    @Test fun featureUnsupportedStartFailureReportsUnsupported() {
        advertisingCallback().onStartFailure(AdvertiseCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED)
        flush()
        assertEquals(SharingAvailability.Unsupported, states.last())
    }

    @Test fun otherStartFailureReportsFailed() {
        advertisingCallback().onStartFailure(AdvertiseCallback.ADVERTISE_FAILED_INTERNAL_ERROR)
        flush()
        assertEquals(SharingAvailability.Failed, states.last())
    }

    @Test fun startSuccessStillReportsAdvertising() {
        advertisingCallback().onStartSuccess(mockk<AdvertiseSettings>(relaxed = true))
        flush()
        assertEquals(SharingAvailability.Advertising, states.last())
    }

    @Test fun advertisingCallbacksAfterCloseAreIgnored() {
        val advertising = advertisingCallback()
        subject.close()
        val before = states.toList()
        advertising.onStartSuccess(mockk<AdvertiseSettings>(relaxed = true))
        advertising.onStartFailure(AdvertiseCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED)
        flush()
        assertEquals(before, states)
    }

    @Test fun lateSuccessStopsItsOwnAdvertisement() {
        val advertising = advertisingCallback()
        subject.close()
        val before = states.toList()

        advertising.onStartSuccess(mockk<AdvertiseSettings>(relaxed = true))
        flush()

        verify(exactly = 2) { advertiser.stopAdvertising(advertising) }
        assertEquals(before, states)
    }

    /** The platform returns no advertiser while the adapter is turning off, yet the advertisement stays. */
    @Test fun closeStopsItsAdvertisementWhenTheAdapterNoLongerReturnsAnAdvertiser() {
        val advertising = advertisingCallback()
        every { adapter.bluetoothLeAdvertiser } returns null

        subject.close()

        verify(exactly = 1) { advertiser.stopAdvertising(advertising) }
    }

    @Test fun lateSuccessLeavesTheNextServerAlone() {
        val first = advertisingCallback()
        subject.close()
        subject = start(listener)
        callback.captured.onServiceAdded(BluetoothGatt.GATT_SUCCESS, service.captured)
        flush()
        val started = mutableListOf<AdvertiseCallback>()
        verify { advertiser.startAdvertising(any(), any(), capture(started)) }
        val second = started.last()
        assertNotEquals(first, second)

        first.onStartSuccess(mockk<AdvertiseSettings>(relaxed = true))
        flush()
        second.onStartSuccess(mockk<AdvertiseSettings>(relaxed = true))
        flush()

        verify(exactly = 0) { advertiser.stopAdvertising(second) }
        assertEquals(SharingAvailability.Advertising, states.last())
    }

    @Test fun lateStopFailureIsIgnored() {
        val advertising = advertisingCallback()
        subject.close()
        val before = states.toList()

        for (failure in listOf(SecurityException(), IllegalStateException())) {
            every { advertiser.stopAdvertising(any<AdvertiseCallback>()) } throws failure
            advertising.onStartSuccess(mockk<AdvertiseSettings>(relaxed = true))
            flush()
        }

        assertEquals(before, states)
    }

    @Test fun nullAdvertiserReportsUnsupported() {
        every { adapter.bluetoothLeAdvertiser } returns null
        callback.captured.onServiceAdded(BluetoothGatt.GATT_SUCCESS, service.captured)
        flush()
        assertEquals(SharingAvailability.Unsupported, states.last())
    }

    @Test fun ninthClientRejectedAndMtuOnlyClientTimesOut() {
        val devices = (0..8).map { device("$it") }
        devices.forEach { callback.captured.onConnectionStateChange(it, 0, BluetoothProfile.STATE_CONNECTED) }
        flush()
        verify { platform.cancelConnection(devices[8]) }
        callback.captured.onMtuChanged(devices[0], 185)
        flush()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
        verify { platform.cancelConnection(devices[0]) }
        subject.close()
    }

    private fun connectOnly(device: BluetoothDevice) {
        callback.captured.onConnectionStateChange(device, 0, BluetoothProfile.STATE_CONNECTED)
        flush()
    }

    private fun drop(device: BluetoothDevice) {
        callback.captured.onConnectionStateChange(device, 0, BluetoothProfile.STATE_DISCONNECTED)
        flush()
    }

    private fun sendRecord(device: BluetoothDevice, transaction: Int = 1) {
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        val value = byteArrayOf(0x80.toByte(), transaction.toByte(), 0, 1, 5)
        callback.captured.onCharacteristicWriteRequest(device, 0, write, false, false, 0, value)
        flush()
    }

    private fun acknowledge(device: BluetoothDevice) {
        callback.captured.onNotificationSent(device, BluetoothGatt.GATT_SUCCESS)
        flush()
    }

    private fun eightClients(): List<BluetoothDevice> = (0..7).map { device("$it").also { device -> subscribe(device) } }

    @Test fun occupiedSlotsLetARealLinkBeTheRefusedOne() {
        SyntheticTransportFixture.occupiedSlots = 7
        try {
            val first = device("0").also { subscribe(it) }
            refusals.clear()

            connectOnly(device("1"))
            sendRecord(first)
            acknowledge(first)

            assertEquals(listOf(true), refusals)
            assertEquals(1, connections.size)
            assertEquals(1, records)
        } finally {
            SyntheticTransportFixture.occupiedSlots = 0
        }
    }

    @Test fun eightClientsKeepWorkingWhileTheNinthIsRefused() {
        val clients = eightClients()
        refusals.clear()
        val ninth = device("8")

        connectOnly(ninth)

        verify { platform.cancelConnection(ninth) }
        assertEquals(listOf(true), refusals)
        assertEquals(8, connections.size)
        clients.forEach {
            sendRecord(it)
            acknowledge(it)
        }
        assertEquals(8, records)
        clients.forEach {
            verify(exactly = 1) { platform.notifyCharacteristicChanged(it, any(), any(), any()) }
            verify(exactly = 0) { platform.cancelConnection(it) }
        }
        subject.close()
    }

    @Test fun aFreedSlotIsUsedAgain() {
        val clients = eightClients()
        val ninth = device("8")
        connectOnly(ninth)

        drop(clients[3])
        assertEquals(false, refusals.last())
        drop(ninth)
        subscribe(ninth)
        sendRecord(ninth)

        assertEquals(9, connections.size)
        assertEquals(1, records)
        subject.close()
    }

    @Test fun repeatedRefusalsChangeNothing() {
        eightClients()
        refusals.clear()
        val ninth = device("8")

        repeat(3) {
            connectOnly(ninth)
            drop(ninth)
        }

        assertEquals(listOf(true, true, true), refusals)
        assertEquals(emptyList<ConnectionGeneration>(), disconnections)
        subject.close()
    }

    @Test fun closeEndsTheRefusal() {
        eightClients()
        connectOnly(device("8"))

        subject.close()

        assertEquals(false, refusals.last())
    }

    @Test fun aClientWithoutCallbacksHoldsBackNobody() {
        val silent = device("0")
        val other = device("1")
        subscribe(silent)
        subscribe(other)

        sendRecord(silent)
        sendRecord(other)
        acknowledge(other)
        sendRecord(other, transaction = 2)
        acknowledge(other)

        verify(exactly = 2) { platform.notifyCharacteristicChanged(other, any(), any(), any()) }
        subject.close()
    }

    @Test fun invalidOperationsNeverReachRecordConsumer() {
        val device = device("a")
        callback.captured.onConnectionStateChange(device, 0, BluetoothProfile.STATE_CONNECTED)
        callback.captured.onMtuChanged(device, 185)
        flush()
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onCharacteristicReadRequest(device, 1, 0, write)
        callback.captured.onExecuteWrite(device, 2, true)
        callback.captured.onCharacteristicWriteRequest(device, 3, write, true, true, 0, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        flush()
        assertEquals(0, records)
        verify { platform.sendResponse(device, 1, BluetoothGatt.GATT_READ_NOT_PERMITTED, 0, null) }
        verify { platform.sendResponse(device, 2, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null) }
        verify { platform.sendResponse(device, 3, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null) }
        subject.close()
    }

    @Test fun duplicateConnectedCallbackKeepsAHealthyLink() {
        val a = device("a")
        subscribe(a)
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_CONNECTED)
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_CONNECTED)
        flush()
        verify(exactly = 0) { platform.cancelConnection(a) }
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onCharacteristicWriteRequest(a, 0, write, false, false, 0, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        flush()
        assertEquals("the duplicate must not reset MTU/subscription state", 1, records)
        subject.close()
    }

    @Test fun aSubscribedLinkIsHeldOnceBeforeItIsReleased() {
        val a = device("a")
        subscribe(a)
        enableNotifications(a)
        subject.close()
        verify(exactly = 1) { platform.connect(a, false) }
        verifyOrder {
            platform.connect(a, false)
            platform.cancelConnection(a)
            platform.close()
        }
    }

    @Test fun aCentralThatNeverSubscribesIsNeverHeld() {
        val a = device("a")
        connectOnly(a)
        callback.captured.onMtuChanged(a, 185)
        flush()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
        subject.close()
        verify(exactly = 0) { platform.connect(any(), any()) }
    }

    @Test fun aNewLinkOfTheSameCentralIsHeldAgain() {
        val a = device("a")
        subscribe(a)
        drop(a)
        subscribe(a)
        verify(exactly = 2) { platform.connect(a, false) }
        subject.close()
    }

    @Test fun aRefusedCentralIsDisconnectedOnceWhenItSubscribes() {
        eightClients()
        val ninth = device("8")
        connectOnly(ninth)
        callback.captured.onMtuChanged(ninth, 185)
        flush()
        verify(exactly = 0) { platform.connect(ninth, any()) }
        enableNotifications(ninth)
        enableNotifications(ninth)
        verify(exactly = 1) { platform.connect(ninth, false) }
        verifyOrder {
            platform.connect(ninth, false)
            platform.cancelConnection(ninth)
        }
        subject.close()
    }

    @Test fun aCentralDroppedByTheDeadlineIsDisconnectedWhenItSubscribes() {
        val a = device("a")
        connectOnly(a)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
        callback.captured.onMtuChanged(a, 185)
        flush()
        enableNotifications(a)
        verifyOrder {
            platform.connect(a, false)
            platform.cancelConnection(a)
        }
        subject.close()
    }

    @Test fun aDismissedCentralThatLeftIsAdmittedAsANewOne() {
        val a = device("a")
        connectOnly(a)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
        drop(a)
        connections.clear()
        subscribe(a)
        sendRecord(a)
        assertEquals(1, connections.size)
        assertEquals(1, records)
        verify(exactly = 1) { platform.connect(a, false) }
        subject.close()
    }

    @Test fun aCentralDroppedWhileItsSubscriptionWaitsIsDisconnected() {
        val a = device("a")
        connectOnly(a)
        callback.captured.onMtuChanged(a, 185)
        flush()
        ShadowSystemClock.advanceBy(Duration.ofSeconds(6))
        // The overdue sweep runs and queues its drop; the write arrives and queues behind it.
        shadowOf(Looper.getMainLooper()).runOneTask()
        writeNotificationsOn(a)
        flush()
        verify(exactly = 1) { platform.connect(a, false) }
        verifyOrder {
            platform.connect(a, false)
            platform.cancelConnection(a)
        }
        subject.close()
    }

    @Test fun anOversizedSubscriptionStillHoldsTheLinkAndIsRejected() {
        val a = device("a")
        connectOnly(a)
        writeNotificationsOn(a, ByteArray(3))
        flush()
        verify(exactly = 1) { platform.connect(a, false) }
        verify(exactly = 1) { platform.sendResponse(a, 9, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null) }
        subject.close()
    }

    @Test fun aRefusedCentralThatWritesAnOversizedValueIsDisconnected() {
        val devices = eightClients()
        val ninth = device("ninth")
        connectOnly(ninth)
        writeNotificationsOn(ninth, ByteArray(3))
        flush()
        verify(exactly = 1) { platform.connect(ninth, false) }
        verify(exactly = 2) { platform.cancelConnection(ninth) } // At the refusal and after the hold.
        devices.forEach { verify(exactly = 0) { platform.cancelConnection(it) } }
        subject.close()
    }

    @Test fun aRefusedCentralThatWritesTwiceBeforeTheLooperRunsIsEndedOnce() {
        eightClients()
        val ninth = device("ninth")
        connectOnly(ninth)
        writeNotificationsOn(ninth)
        writeNotificationsOn(ninth)
        flush()
        verify(exactly = 1) { platform.connect(ninth, false) }
        subject.close()
    }

    @Test fun aNewLinkQueuedBehindADropIsNotEndedByItsFirstWrite() {
        val a = device("a")
        connectOnly(a)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
        io.mockk.clearMocks(platform, answers = false)
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_DISCONNECTED)
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_CONNECTED)
        writeNotificationsOn(a)
        flush()
        verify(exactly = 0) { platform.cancelConnection(a) }
        subject.close()
    }

    @Test fun aRefusedCentralThatWritesBeforeTheRefusalIsHandledIsDisconnected() {
        eightClients()
        val ninth = device("ninth")
        callback.captured.onConnectionStateChange(ninth, 0, BluetoothProfile.STATE_CONNECTED)
        writeNotificationsOn(ninth) // The looper has not refused the central yet.
        writeNotificationsOn(ninth)
        flush()
        verify(exactly = 1) { platform.connect(ninth, false) }
        verify(exactly = 2) { platform.cancelConnection(ninth) } // At the refusal and after the hold.
        subject.close()
    }

    @Test fun anAdmittedCentralThatWritesBeforeItsAdmissionIsHandledIsHeld() {
        val a = device("a")
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_CONNECTED)
        writeNotificationsOn(a) // The looper has not admitted the central yet.
        flush()
        verify(exactly = 1) { platform.connect(a, false) }
        subject.close()
    }

    @Test fun aSubscriptionRefusedByTheIngressLimitHoldsTheLinkBeforeTheDisconnect() {
        val a = device("a")
        connectOnly(a)
        repeat(16) { write(a, byteArrayOf(0x80.toByte(), 1, 0, 1, 5)) } // Fills the peer's slots.
        writeNotificationsOn(a)
        flush()
        verifyOrder {
            platform.connect(a, false)
            platform.cancelConnection(a)
        }
        subject.close()
    }

    @Test fun aHeldLinkThatWasReleasedIsNotHeldAgain() {
        val a = device("a")
        subscribe(a)
        val descriptor = service.captured.getCharacteristic(SharingGattServer.NOTIFY_UUID)
            .getDescriptor(SharingGattServer.CCCD_UUID)
        callback.captured.onDescriptorWriteRequest(a, 9, descriptor, false, true, 0, BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE)
        flush()
        enableNotifications(a)
        verify(exactly = 1) { platform.connect(a, false) }
        subject.close()
    }

    @Test fun aRevokedPermissionDuringSetupIsReported() {
        val a = device("a")
        every { platform.connect(a, false) } throws SecurityException()
        subscribe(a)
        assertEquals(SharingAvailability.PermissionRequired, states.last())
        subject.close()
    }

    @Test fun capacityRefusalStillCancelsOnlyTheRefusedClient() {
        val devices = (0..8).map { device("$it") }
        devices.forEach { callback.captured.onConnectionStateChange(it, 0, BluetoothProfile.STATE_CONNECTED) }
        devices.take(8).forEach { callback.captured.onConnectionStateChange(it, 0, BluetoothProfile.STATE_CONNECTED) }
        flush()
        verify(exactly = 1) { platform.cancelConnection(devices[8]) }
        devices.take(8).forEach { verify(exactly = 0) { platform.cancelConnection(it) } }
        subject.close()
    }

    @Test fun subscriptionBeforeMtuIsRejectedAndRecordIoStaysGatedUntilMtuThenCccd() {
        val a = device("a")
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_CONNECTED)
        flush()
        val descriptor = service.captured.getCharacteristic(SharingGattServer.NOTIFY_UUID)
            .getDescriptor(SharingGattServer.CCCD_UUID)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onDescriptorWriteRequest(a, 4, descriptor, false, true, 0, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
        flush()
        verify { platform.sendResponse(a, 4, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null) }
        callback.captured.onCharacteristicWriteRequest(a, 0, write, false, false, 0, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        flush()
        assertEquals("no record I/O before MTU and CCCD", 0, records)
        callback.captured.onMtuChanged(a, 517)
        callback.captured.onDescriptorWriteRequest(a, 5, descriptor, false, true, 0, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
        callback.captured.onCharacteristicWriteRequest(a, 0, write, false, false, 0, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        flush()
        verify { platform.sendResponse(a, 5, BluetoothGatt.GATT_SUCCESS, 0, null) }
        assertEquals(1, records)
        subject.close()
    }

    @Test fun maximumRecordNotificationsNeverExceed512BytesAtMtu517() {
        response = ByteArray(4096) { (it * 7 + 1).toByte() }
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val a = device("a")
        subscribe(a, 517)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onCharacteristicWriteRequest(a, 0, write, false, false, 0, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        flush()
        repeat(9) {
            callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
            flush()
        }
        assertEquals(List(8) { 512 } + 36, sent.map { it.size })
        assertArrayEquals(response, sent.flatMap { it.drop(4) }.toByteArray())
        assertTrue(sent.all { it.size <= 512 })
        verify(exactly = 0) { platform.cancelConnection(a) }
        subject.close()
    }

    @Test fun inboundWritesAbove512BytesAreDroppedBeforeReachingTheTransport() {
        val a = device("a")
        subscribe(a, 517)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onCharacteristicWriteRequest(
            a,
            0,
            write,
            false,
            false,
            0,
            byteArrayOf(0x80.toByte(), 1, 0xff.toByte(), 0xff.toByte()) + ByteArray(509),
        )
        flush()
        assertEquals(0, records)
        // the exact-budget frame (512 bytes: 4 + 508) is accepted when it completes a record
        callback.captured.onCharacteristicWriteRequest(
            a,
            0,
            write,
            false,
            false,
            0,
            byteArrayOf(0x80.toByte(), 2, 0x01, 0xfc.toByte()) + ByteArray(508),
        )
        flush()
        assertEquals(1, records)
        subject.close()
    }

    @Test fun optInSyntheticPushFiresOncePerSubscriptionAndIsOffByDefault() {
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val quiet = device("quiet")
        subscribe(quiet, 517)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(3))
        assertEquals("off by default: nothing is pushed", 0, sent.size)
        SyntheticTransportFixture.unsolicitedAfterMillis = 2000
        SyntheticTransportFixture.unsolicitedEvidence.clear()
        try {
            val a = device("a")
            subscribe(a, 517)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1900))
            assertEquals("not before the configured delay", 0, sent.size)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))
            repeat(9) {
                callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
                flush()
            }
            assertEquals(List(8) { 512 } + 36, sent.map { it.size })
            assertArrayEquals(SyntheticTransportFixture.unsolicited(), sent.flatMap { it.drop(4) }.toByteArray())
            val evidence = SyntheticTransportFixture.unsolicitedEvidence.single()
            assertEquals(true, evidence.queued)
            assertEquals(SyntheticTransportFixture.sha256Hex(SyntheticTransportFixture.unsolicited()), evidence.sha256)
            assertTrue("peers are hashed, not raw addresses", evidence.peer.length == 8 && evidence.peer != "a")
        } finally {
            SyntheticTransportFixture.unsolicitedAfterMillis = null
            SyntheticTransportFixture.unsolicitedEvidence.clear()
            subject.close()
        }
    }

    private fun frame(index: Int, final: Boolean, total: Int, payload: Int) = byteArrayOf(
        (index or if (final) 0x80 else 0).toByte(),
        1,
        (total shr 8).toByte(),
        total.toByte(),
    ) + ByteArray(payload) { 9 }

    private fun write(device: BluetoothDevice, value: ByteArray) {
        val characteristic = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onCharacteristicWriteRequest(device, 0, characteristic, false, false, 0, value)
    }

    private fun field(target: Any, name: String): Any {
        val declared = target.javaClass.getDeclaredField(name).apply { isAccessible = true }
        return requireNotNull(declared.get(target))
    }

    private fun waitingEntries(): List<PendingIngress.Entry> {
        val waiting = field(field(subject, "pendingIngress"), "waiting") as Set<*>
        return waiting.filterIsInstance<PendingIngress.Entry>()
    }

    private fun slotsInUse(): Int = (field(field(subject, "ingress"), "pending") as Map<*, *>).size

    @Test fun closeErasesCopiesThatWaitForTheLooper() {
        val a = device("a")
        val b = device("b")
        subscribe(a)
        subscribe(b)
        write(a, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        write(b, byteArrayOf(0x80.toByte(), 1, 0, 1, 6))
        val copies = waitingEntries().map { it.bytes }
        assertEquals(2, copies.size)

        subject.close()

        copies.forEach { assertArrayEquals(ByteArray(5), it) }
        assertEquals(0, slotsInUse())
        flush()
        assertEquals(0, records)
    }

    @Test fun closeWhileProcessingErasesTheValueOnce() {
        var delivered = 0
        subject = start(object : ConnectionListener by listener {
            override fun onRecord(gen: ConnectionGeneration, bytes: ByteArray, admission: RecordAdmission) {
                delivered++
                subject.close()
                admission.release()
            }
        })
        val a = device("a")
        subscribe(a)
        write(a, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        val copy = waitingEntries().single().bytes

        flush()

        assertEquals(1, delivered)
        assertArrayEquals(ByteArray(5), copy)
        assertEquals(0, slotsInUse())
    }

    @Test fun writeAfterCloseIsRefused() {
        val a = device("a")
        subscribe(a)
        subject.close()

        write(a, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        flush()

        assertTrue(waitingEntries().isEmpty())
        assertEquals(0, records)
    }

    @Test fun controlPartialRecordCompletesWithoutAMalformedFrame() {
        val a = device("a")
        subscribe(a, 517)
        write(a, frame(0, false, 509, 508))
        write(a, frame(1, true, 0, 1))
        flush()
        assertEquals("the control sequence must deliver, or the next test proves nothing", 1, records)
        subject.close()
    }

    @Test fun overBudgetFrameDiscardsTheEarlierPartialSoItCanNeverCompleteAcrossIt() {
        val a = device("a")
        subscribe(a, 517)
        write(a, frame(0, false, 509, 508))
        write(a, ByteArray(513) { 7 }) // 513 > 512: dropped before copying, but still malformed
        write(a, frame(1, true, 0, 1))
        flush()
        assertEquals("old partial must not be delivered", 0, records)
        // the peer is not punished beyond the discard: a fresh transaction completes normally
        write(a, byteArrayOf(0x80.toByte(), 2, 0, 1, 5))
        flush()
        assertEquals(1, records)
        subject.close()
    }

    @Test fun malformedFramesAreOrderedAndBoundedPerPeer() {
        val a = device("a")
        val b = device("b")
        subscribe(a, 517)
        subscribe(b, 517)
        write(b, frame(0, false, 509, 508))
        // a flood of oversize values from `a` is bounded by its ingress budget (and fails `a` closed); it never touches `b`
        repeat(500) { write(a, ByteArray(600)) }
        write(b, frame(1, true, 0, 1))
        flush()
        assertEquals("another peer's partial is unaffected", 1, records)
        // the flood saturated a's ingress, so a was failed closed (bounded, not queued forever); it reconnects
        verify(exactly = 1) { platform.cancelConnection(a) }
        subscribe(a, 517)
        // valid frames queued BEFORE the oversize one still count; only later fragments are cut off
        write(a, frame(0, false, 509, 508))
        write(a, frame(1, true, 0, 1))
        write(a, ByteArray(513))
        flush()
        assertEquals(2, records)
        subject.close()
    }

    @Test fun saturatedIngressFailsTheMalformedPeerClosedInsteadOfDroppingTheDiscard() {
        val a = device("a")
        val b = device("b")
        subscribe(a, 517)
        subscribe(b, 517)
        // No flush between writes: all of a's callbacks stay pending, so its 16-slot ingress budget fills.
        write(a, frame(0, false, 509, 508)) // 1: the partial that must never complete
        repeat(15) { write(a, frame(1, true, 0, 0).also { it[1] = 9 }) } // 15 valid stray frames, ignored
        write(a, ByteArray(513)) // cannot acquire a slot: the discard cannot be queued
        flush() // drain everything
        write(a, frame(1, true, 0, 1)) // otherwise-valid final for the old partial
        flush()
        assertEquals("the old partial must never be delivered", 0, records)
        verify { platform.cancelConnection(a) }
        verify(exactly = 0) { platform.cancelConnection(b) }
        write(b, byteArrayOf(0x80.toByte(), 3, 0, 1, 5))
        flush()
        assertEquals("the unaffected peer still works", 1, records)
        subject.close()
    }

    @Test fun overflowDisconnectIsQueuedAtMostOncePerPeerAndClearedOnReconnect() {
        val a = device("a")
        subscribe(a, 517)
        repeat(16) { write(a, frame(1, true, 0, 0).also { it[1] = 9 }) }
        repeat(50) { write(a, ByteArray(600)) }
        flush()
        verify(exactly = 1) { platform.cancelConnection(a) }
        // a reconnect starts clean: nothing stale from the overflow remains
        subscribe(a, 517)
        write(a, byteArrayOf(0x80.toByte(), 4, 0, 1, 5))
        flush()
        assertEquals(1, records)
        subject.close()
    }

    @Test fun oversizedValueOnAnInvalidOperationIsRejectedWithoutTouchingThePartial() {
        val a = device("a")
        subscribe(a, 517)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        write(a, frame(0, false, 509, 508))
        callback.captured.onCharacteristicWriteRequest(a, 77, write, false, true, 0, ByteArray(513))
        write(a, frame(1, true, 0, 1))
        flush()
        verify { platform.sendResponse(a, 77, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null) }
        assertEquals("an invalid operation is not a malformed frame: the partial is untouched", 1, records)
        subject.close()
    }

    private fun stray() = frame(1, true, 0, 0).also { it[1] = 9 } // valid, ignored: no such transaction

    private fun saturatedMalformedScenario(mtu: Int, partialTotal: Int, partialPayload: Int, malformed: ByteArray?): Int {
        val a = device("a")
        val b = device("b")
        subscribe(a, mtu)
        subscribe(b, mtu)
        write(a, frame(0, false, partialTotal, partialPayload)) // 1 pending: the partial
        repeat(15) { write(a, stray()) } // 15 ignored stray continuations: 16 slots full
        if (malformed != null) write(a, malformed) // cannot acquire a slot, must not be silently lost
        flush() // drain
        write(a, frame(1, true, 0, partialTotal - partialPayload)) // otherwise-valid final
        flush()
        if (malformed != null) {
            verify(exactly = 1) { platform.cancelConnection(a) }
        } else {
            verify(exactly = 0) { platform.cancelConnection(a) }
        }
        verify(exactly = 0) { platform.cancelConnection(b) }
        write(b, byteArrayOf(0x80.toByte(), 3, 0, 1, 5))
        flush()
        subject.close()
        return records
    }

    @Test fun controlAtMtu185PartialCompletesWithoutTheMalformedFrame() {
        assertEquals(2, saturatedMalformedScenario(185, 179, 178, null)) // a's record + b's record
    }

    @Test fun oversizeForMtu185FrameOf183BytesUnderSaturationNeverLetsTheOldPartialComplete() {
        // 183 > attribute budget 182 at MTU 185 but < 512, so it takes the normal admission path
        assertEquals("only b's record", 1, saturatedMalformedScenario(185, 179, 178, ByteArray(183)))
    }

    @Test fun controlAtMtu517PartialCompletesWithoutTheMalformedFrame() {
        assertEquals(2, saturatedMalformedScenario(517, 509, 508, null))
    }

    @Test fun headerlessFrameUnderSaturationNeverLetsTheOldPartialCompleteAtMtu517() {
        assertEquals("only b's record", 1, saturatedMalformedScenario(517, 509, 508, ByteArray(3)))
    }

    @Test fun manyRefusedAdmissionsQueueOneDisconnectAndReconnectIsClean() {
        val a = device("a")
        subscribe(a, 185)
        repeat(16) { write(a, stray()) }
        repeat(50) { write(a, ByteArray(183)) } // all refused: still ONE disconnect
        flush()
        verify(exactly = 1) { platform.cancelConnection(a) }
        subscribe(a, 185)
        write(a, byteArrayOf(0x80.toByte(), 4, 0, 1, 5))
        flush()
        assertEquals(1, records)
        subject.close()
    }

    private fun TransportTelemetry.events() = snapshot().peers.flatMap { it.events }
    private fun TransportTelemetry.processedLabels() = events().filter { it.kind == "fragment_processed" }.map { it.label }
    private fun TransportTelemetry.eventLabels(kind: String) = events().filter { it.kind == kind }.map { it.label }

    private fun withTelemetry(block: (TransportTelemetry) -> Unit) {
        val telemetry = TransportTelemetry("test", { 1L }, { 2L })
        SyntheticTransportFixture.telemetry = telemetry
        try {
            block(telemetry)
        } finally {
            subject.close()
            SyntheticTransportFixture.telemetry = null
        }
    }

    private fun writeFrame(device: BluetoothDevice, frame: ByteArray) {
        write(device, frame)
        flush()
    }

    @Test fun inboundEvidenceDistinguishesEveryNegativeTransportOutcome() = withTelemetry { telemetry ->
        val a = device("a")
        subscribe(a, 185)
        writeFrame(a, ByteArray(183)) // above the MTU 185 attribute budget, below the 512 cap
        writeFrame(a, byteArrayOf(0x80.toByte(), 0, 0, 1, 5)) // transaction 0
        writeFrame(a, byteArrayOf(0, 2, 0, 0, 5)) // declared length 0
        writeFrame(a, byteArrayOf(0x81.toByte(), 3, 0, 0, 5)) // continuation without a partial
        writeFrame(a, byteArrayOf(0, 4, 0, 179.toByte()) + ByteArray(178)) // live partial
        writeFrame(a, byteArrayOf(0x82.toByte(), 4, 0, 0, 9)) // out of order
        writeFrame(a, byteArrayOf(0, 5, 0, 179.toByte()) + ByteArray(100)) // short non-final payload
        writeFrame(a, byteArrayOf(0, 6, 0, 179.toByte()) + ByteArray(178)) // live partial
        writeFrame(a, byteArrayOf(0, 6, 0, 179.toByte()) + ByteArray(178)) // duplicate start

        assertEquals(
            listOf(
                "invalid_frame_size",
                "invalid_transaction",
                "invalid_length",
                "missing_partial",
                "partial",
                "invalid_order",
                "invalid_payload_size",
                "partial",
                "conflict",
            ),
            telemetry.processedLabels(),
        )
        val events = telemetry.events()
        assertTrue("rejected frames never complete a record", events.none { it.kind == "record_complete" })
        assertTrue("rejected frames never generate a reply", events.none { it.kind == "reply_generated" })
        assertEquals(0, records)
        verify(exactly = 0) { platform.cancelConnection(a) }
    }

    @Test fun allocationRefusalIsReportedWhileLivePartialsStillComplete() = withTelemetry { telemetry ->
        val a = device("a")
        subscribe(a, 185)
        writeFrame(a, byteArrayOf(0, 1, 0, 200.toByte()) + ByteArray(178))
        writeFrame(a, byteArrayOf(0, 2, 0, 200.toByte()) + ByteArray(178))
        writeFrame(a, byteArrayOf(0, 3, 0, 200.toByte()) + ByteArray(178))
        assertEquals(listOf("partial", "partial", "allocation_limit"), telemetry.processedLabels())
        assertEquals("a refused start is not a delivery", 0, records)
        assertEquals(0, telemetry.eventLabels("record_complete").size)
        verify(exactly = 0) { platform.cancelConnection(a) }

        writeFrame(a, byteArrayOf(0x81.toByte(), 1, 0, 0) + ByteArray(22))
        writeFrame(a, byteArrayOf(0x81.toByte(), 2, 0, 0) + ByteArray(22))
        assertEquals("both live partials survived the refused third start", 2, records)
        assertEquals(listOf("accepted", "accepted"), telemetry.eventLabels("reply_queue"))
    }

    @Test fun inboundEvidenceSeparatesUnadmittedAndOversizedValues() = withTelemetry { telemetry ->
        val a = device("a")
        subscribe(a, 517)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        callback.captured.onCharacteristicWriteRequest(
            device("stranger"),
            0,
            write,
            false,
            false,
            0,
            byteArrayOf(0x80.toByte(), 1, 0, 1, 5),
        )
        flush()
        callback.captured.onCharacteristicWriteRequest(a, 0, write, false, false, 0, ByteArray(513) { 7 })
        flush()

        assertEquals(listOf("not_admitted_or_overflowed"), telemetry.eventLabels("fragment_dropped"))
        assertEquals(listOf("oversized"), telemetry.eventLabels("fragment_rejected"))
        val oversized = telemetry.events().single { it.kind == "fragment_received" && it.bytes == 513 }
        assertNull("an oversized value is never hashed or retained", oversized.sha256)
        assertEquals(0, records)
    }

    @Test fun ingressSaturationIsReportedAtTheDroppedFrameBoundary() = withTelemetry { telemetry ->
        val a = device("a")
        val b = device("b")
        subscribe(a, 185)
        subscribe(b, 185)
        write(a, frame(0, false, 179, 178))
        repeat(15) { write(a, stray()) }
        write(a, ByteArray(183)) // no ingress slot left: the frame cannot be copied or processed
        flush()
        assertEquals(listOf("ingress_limit"), telemetry.eventLabels("fragment_dropped"))
        verify(exactly = 1) { platform.cancelConnection(a) }
        verify(exactly = 0) { platform.cancelConnection(b) }
    }

    @Test fun closeReportsQueuedInboundWorkAsDroppedInsteadOfSilentlyRemovingIt() = withTelemetry { telemetry ->
        val a = device("a")
        subscribe(a)
        write(a, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        assertEquals("frame stays queued until the looper runs", 0, records)

        subject.close()

        val events = telemetry.events()
        assertTrue(events.any { it.kind == "fragment_received" })
        assertTrue("queued work must not be reported as processed", events.none { it.kind == "fragment_processed" })
        val dropped = events.single { it.kind == "fragment_dropped" }
        assertEquals("server_closed", dropped.label)
        assertEquals(5, dropped.bytes)
        assertEquals(0, records)
    }

    @Test fun finalSnapshotAfterCloseKeepsIncompleteAndLateCallbackEvidence() = withTelemetry { telemetry ->
        val a = device("a")
        subscribe(a)
        writeFrame(a, byteArrayOf(0x80.toByte(), 1, 0, 1, 5))
        assertEquals(1, telemetry.snapshot().peers.single().pendingUnresolved)
        assertEquals(1, records)

        subject.close()
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()

        val snapshot = telemetry.snapshot()
        val peer = snapshot.peers.single()
        assertEquals("the pending callback is incomplete evidence, not a loss", 1, peer.pendingUnresolved)
        assertEquals(1, peer.callbacksAfterClose)
        assertEquals(0, peer.callbacks)
        assertFalse(snapshot.clean)
        assertTrue(telemetry.events().any { it.kind == "callback_after_close" })
        assertTrue(
            "the main-looper hop was closed, so it must not be reported as processed",
            telemetry.events().none { it.kind == "notify_callback" },
        )
    }

    @Test fun echoBytesOnNormalPathGetNoPlaintextReply() {
        TransportMode.instrumentationEcho = false
        val scope = CoroutineScope(UnconfinedTestDispatcher())
        try {
            val vel = byteArrayOf(0x56, 0x45, 0x4c, 1)

            // The instrumentation echo is inert unless its mode is explicitly enabled.
            val echoed = mutableListOf<ByteArray>()
            val echo = InstrumentationEchoListener(
                object : SessionTransport {
                    override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean {
                        echoed += bytes.copyOf()
                        return true
                    }

                    override fun close(gen: ConnectionGeneration) = Unit
                },
            )
            echo.onRecord(ConnectionGeneration("a", 9), vel.copyOf(), admission())
            assertTrue("the echo listener must never answer beside the session engine", echoed.isEmpty())

            subject.close()
            val sent = mutableListOf<ByteArray>()
            every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
            lateinit var server: SharingGattServer
            val transport = object : SessionTransport {
                override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean = server.send(gen, bytes, token)

                override fun close(gen: ConnectionGeneration) = server.close(gen)
            }
            val host = SessionHost(
                scope,
                transport,
                {
                    PhoneSessionEngine(
                        localInstallationId = ByteArray(16),
                        signer = IdentitySigner { error("an unknown peer is never signed for") },
                        lookup = PeerLookup { null },
                        clock = { 0L },
                        nonce = { ByteArray(16) },
                    )
                },
                NoTrust,
                { 0L },
            )
            server = start(host)
            subject = server
            val peer = device("a")
            subscribe(peer)
            val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
            callback.captured.onCharacteristicWriteRequest(peer, 0, write, false, false, 0, byteArrayOf(0x80.toByte(), 1, 0, 4) + vel)
            flush()

            val reply = sent.single().copyOfRange(4, sent.single().size)
            assertTrue("no plaintext echo is ever queued", reply.contentEquals(byteArrayOf(0x0F, 0, 0)))
            assertFalse("the plaintext VEL bytes never reach the wire", reply.contentEquals(vel))
            callback.captured.onNotificationSent(peer, BluetoothGatt.GATT_SUCCESS)
            flush()
            verify { platform.cancelConnection(peer) }
        } finally {
            TransportMode.instrumentationEcho = false
            scope.cancel()
            subject.close()
        }
    }

    @Test fun recordAdmissionsBoundQueuedInboundWorkUntilReleased() {
        subject.close()
        val held = mutableListOf<RecordAdmission>()
        val delivered = mutableListOf<Int>()
        subject = start(
            object : ConnectionListener {
                override fun onConnected(gen: ConnectionGeneration) = Unit

                override fun onRecord(gen: ConnectionGeneration, bytes: ByteArray, admission: RecordAdmission) {
                    delivered += bytes.size
                    bytes.fill(0)
                    held += admission // the engine is still working: the ingress slot stays taken
                }

                override fun onDisconnected(gen: ConnectionGeneration) = Unit
                override fun onSendComplete(gen: ConnectionGeneration, token: Long, ok: Boolean) = Unit
            },
        )
        val a = device("a")
        subscribe(a, 517)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        repeat(16) { index ->
            callback.captured.onCharacteristicWriteRequest(
                a,
                index,
                write,
                false,
                false,
                0,
                byteArrayOf(0x80.toByte(), (index + 1).toByte(), 0, 1, 5),
            )
        }
        callback.captured.onCharacteristicWriteRequest(a, 99, write, false, false, 0, byteArrayOf(0x80.toByte(), 17, 0, 1, 5))
        flush()

        assertEquals("held admissions bound the queued records", 16, delivered.size)
        verify { platform.cancelConnection(a) }
        held.forEach { it.release() }
        assertEquals(16, held.size)
        subject.close()
    }

    @Test fun oldGenerationSendIsRefusedAfterReconnect() {
        val a = device("a")
        subscribe(a, 517)
        val old = connections.last()
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_DISCONNECTED)
        flush()
        subscribe(a, 517)
        val fresh = connections.last()
        assertNotEquals("reconnect always starts a new generation", old.serial, fresh.serial)

        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        assertFalse("an ended generation can never enqueue", subject.send(old, byteArrayOf(1, 2, 3, 4), 1L))
        flush()
        assertTrue(sent.isEmpty())

        assertTrue(subject.send(fresh, byteArrayOf(5, 6, 7, 8), 2L))
        flush()
        assertEquals(1, sent.size)
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(2L to true), completions)
    }

    @Test fun staleNotificationCallbackNeverAcknowledgesTheNewGeneration() {
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val a = device("a")
        subscribe(a, 517)
        val old = connections.last()
        assertTrue(subject.send(old, ByteArray(1016) { 3 }, 77L))
        flush()
        assertEquals("the first fragment is in flight for the old generation", 1, sent.size)

        // Link loss before the callback, then a new generation takes the same address.
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_DISCONNECTED)
        flush()
        subscribe(a, 517)
        val fresh = connections.last()
        assertEquals("the dropped tokened record is reported failed", listOf(77L to false), completions)

        assertTrue(subject.send(fresh, ByteArray(1016) { 9 }, 88L))
        flush()
        assertEquals("the replacement waits for the old fragment's callback", 1, sent.size)

        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals("the stale ack is consumed and releases the replacement", 2, sent.size)
        assertEquals("a delayed ack cannot complete anything", listOf(77L to false), completions)

        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals("the new generation completes its own record only", listOf(77L to false, 88L to true), completions)
    }

    @Test fun staleCallbackAfterQuarantineTimeoutKeepsTheReplacementFenced() {
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val a = device("a")
        subscribe(a, 517)
        val old = connections.last()
        assertTrue(subject.send(old, ByteArray(1016) { 3 }, 77L))
        flush()
        assertEquals(1, sent.size)

        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_DISCONNECTED)
        flush()
        subscribe(a, 517)
        val fresh = connections.last()
        assertEquals(listOf(77L to false), completions)
        assertTrue(subject.send(fresh, ByteArray(20) { 4 }, 88L))
        flush()
        assertEquals("the outstanding callback holds the replacement", 1, sent.size)

        // No stale ack arrived within the quarantine. The callback is now ambiguous, but it is
        // still owed: the address must never pump while it is unaccounted for.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(4))
        assertEquals("an expired quarantine never releases the pump", 1, sent.size)

        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(
            "the ambiguous callback closes the fenced link and completes nothing",
            listOf(77L to false, 88L to false),
            completions,
        )
        verify { platform.cancelConnection(a) }
    }

    @Test fun secondReconnectKeepsFencingUntilEveryOwedCallbackArrives() {
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val a = device("a")
        subscribe(a, 517)
        val first = connections.last()
        assertTrue(subject.send(first, ByteArray(1016) { 3 }, 77L))
        flush()
        assertEquals(1, sent.size)
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_DISCONNECTED)
        flush()

        // Second generation: fenced by the first generation's owed callback, even after the
        // quarantine window passes.
        subscribe(a, 517)
        val second = connections.last()
        assertTrue(subject.send(second, ByteArray(20) { 4 }, 88L))
        flush()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2))
        assertEquals("the owed callback keeps the second generation fenced", 1, sent.size)

        // The delayed first-generation ack is ambiguous: it closes the second generation without
        // completing anything. Its own pending record is reported failed with the link.
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(77L to false, 88L to false), completions)
        assertEquals("nothing else was ever sent", 1, sent.size)

        // Third generation: nothing is owed any more, so its own callback is the only one that
        // can complete its record.
        subscribe(a, 517)
        val third = connections.last()
        assertTrue(subject.send(third, ByteArray(20) { 6 }, 99L))
        flush()
        assertEquals("the third generation sends immediately", 2, sent.size)

        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(77L to false, 88L to false, 99L to true), completions)
    }

    @Test fun successiveExpiredQuarantinesNeverCompleteACurrentToken() {
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val a = device("a")

        // Generation 1: a token is in flight when the link dies, so one callback is owed.
        subscribe(a, 517)
        val first = connections.last()
        assertTrue(subject.send(first, ByteArray(1016) { 1 }, 11L))
        flush()
        assertEquals(1, sent.size)
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_DISCONNECTED)
        flush()
        assertEquals(listOf(11L to false), completions)

        // Generation 2: it may not send, and repeated expiry sweeps never change that. This is
        // the regression: an expired quarantine used to release the pump, letting a second
        // generation die with its own callback owed while only one ambiguity marker existed.
        subscribe(a, 517)
        val second = connections.last()
        assertTrue(subject.send(second, ByteArray(20) { 2 }, 22L))
        flush()
        repeat(3) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2))
            assertEquals("expiry never releases the pump", 1, sent.size)
        }

        // The delayed first callback is ambiguous: it closes the second link and reports its
        // unsent token failed. No record is completed.
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(11L to false, 22L to false), completions)

        // Two more delayed successes with no live generation cannot fabricate a completion.
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(
            "no delayed callback ever completes a token",
            listOf(11L to false, 22L to false),
            completions,
        )

        // Generation 3: every owed callback is accounted for, so its own ack completes it.
        subscribe(a, 517)
        val third = connections.last()
        assertTrue(subject.send(third, ByteArray(20) { 3 }, 33L))
        flush()
        assertEquals(2, sent.size)
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(11L to false, 22L to false, 33L to true), completions)
    }

    @Test fun staleCallbackCardinalitySurvivesExpiry() {
        // The per-address tracker is the fix's core: N owed callbacks stay N, even after every
        // one of them has expired. A set/Boolean could only ever represent one.
        val callbacks = SharingGattServer.StaleCallbacks()
        callbacks.add(0L)
        callbacks.add(10L)
        callbacks.add(20L)
        assertTrue(callbacks.outstanding)

        callbacks.expire(5_000L)
        assertEquals("three expired callbacks are still owed", true, callbacks.outstanding)
        assertEquals("the first expired callback is ambiguous", false, callbacks.consume(5_000L))
        assertTrue("two remain", callbacks.outstanding)
        assertEquals(false, callbacks.consume(5_000L))
        assertTrue("one remains", callbacks.outstanding)
        assertEquals(false, callbacks.consume(5_000L))
        assertEquals("nothing is owed once all three arrived", false, callbacks.outstanding)
        assertNull(callbacks.consume(5_000L))

        // A callback inside its quarantine is still trustworthy and releases the pump.
        callbacks.add(10_000L)
        assertEquals(true, callbacks.consume(10_500L))
        assertEquals(false, callbacks.outstanding)
    }

    private fun writeCccd(device: BluetoothDevice, requestId: Int, value: ByteArray, responseNeeded: Boolean = true) {
        val descriptor = service.captured.getCharacteristic(SharingGattServer.NOTIFY_UUID)
            .getDescriptor(SharingGattServer.CCCD_UUID)
        callback.captured.onDescriptorWriteRequest(device, requestId, descriptor, false, responseNeeded, 0, value)
    }

    @Test fun disablingNotificationsAnswersAndEndsTheLink() {
        val a = device("a")
        subscribe(a)
        writeCccd(a, 21, BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE)
        flush()
        verify(exactly = 1) { platform.cancelConnection(a) }
        verify(exactly = 1) { platform.sendResponse(a, 21, BluetoothGatt.GATT_SUCCESS, 0, null) }
        verifyOrder {
            platform.cancelConnection(a)
            platform.sendResponse(a, 21, BluetoothGatt.GATT_SUCCESS, 0, null)
        }
        assertEquals(connections, disconnections)
    }

    @Test fun repeatedEnableAndUnknownCccdValuesLeaveTheLinkAlone() {
        val a = device("a")
        subscribe(a)
        writeCccd(a, 22, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE, responseNeeded = false)
        writeCccd(a, 23, BluetoothGattDescriptor.ENABLE_INDICATION_VALUE)
        flush()
        verify(exactly = 0) { platform.cancelConnection(a) }
        verify(exactly = 0) { platform.sendResponse(a, 22, any(), any(), any()) }
        verify(exactly = 1) { platform.sendResponse(a, 23, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null) }
        assertTrue(disconnections.isEmpty())
    }

    @Test fun failedCallbackOfTheLiveFragmentFailsItsRecordAndTheLink() {
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val a = device("a")
        subscribe(a, 517)
        assertTrue(subject.send(connections.last(), ByteArray(20) { 1 }, 5L))
        flush()
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_FAILURE)
        flush()
        assertEquals(listOf(5L to false), completions)
        assertEquals(connections, disconnections)
        verify(exactly = 1) { platform.cancelConnection(a) }

        // The failed callback consumed its flight, so nothing fences the next link.
        subscribe(a, 517)
        assertTrue(subject.send(connections.last(), ByteArray(20) { 2 }, 6L))
        flush()
        assertEquals("the next link sends without waiting for another callback", 2, sent.size)
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(5L to false, 6L to true), completions)
    }

    @Test fun fragmentQueuedForAnEndedGenerationNeverReachesTheNextOne() = withTelemetry { telemetry ->
        val a = device("a")
        subscribe(a)
        val write = service.captured.getCharacteristic(SharingGattServer.WRITE_UUID)
        val frame = byteArrayOf(0x80.toByte(), 1, 0, 1, 5)
        // Nothing is flushed in between: the write arrives while the old generation is still current.
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_DISCONNECTED)
        callback.captured.onConnectionStateChange(a, 0, BluetoothProfile.STATE_CONNECTED)
        callback.captured.onMtuChanged(a, 185)
        writeCccd(a, 24, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
        callback.captured.onCharacteristicWriteRequest(a, 0, write, false, false, 0, frame)
        flush()
        assertEquals(2, connections.size)
        assertEquals("the stale fragment is dropped", 0, records)
        val dropped = telemetry.snapshot().peers.flatMap { it.events }.filter { it.kind == "fragment_dropped" }
        assertEquals(listOf("stale_generation"), dropped.map { it.label })

        callback.captured.onCharacteristicWriteRequest(a, 0, write, false, false, 0, frame)
        flush()
        assertEquals("the new generation receives its own record", 1, records)
    }

    @Test fun duplicateNotificationCallbackNeverAcknowledgesASecondRecord() {
        val sent = mutableListOf<ByteArray>()
        every { platform.notifyCharacteristicChanged(any(), any(), any(), capture(sent)) } returns 0
        val a = device("a")
        subscribe(a, 517)
        val gen = connections.last()
        assertTrue(subject.send(gen, ByteArray(20) { 1 }, 5L))
        flush()
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(5L to true), completions)

        // Nothing else is queued: a repeated success cannot fabricate a completion.
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(5L to true), completions)

        assertTrue(subject.send(gen, ByteArray(20) { 2 }, 6L))
        flush()
        callback.captured.onNotificationSent(a, BluetoothGatt.GATT_SUCCESS)
        flush()
        assertEquals(listOf(5L to true, 6L to true), completions)
    }
}

private object NoTrust : InstallationTrustRepository {
    override suspend fun identity(): InstallationIdentity = error("no trust in this fixture")
    override suspend fun peers(): List<TrustedPeer> = emptyList()
    override suspend fun activePeers(): List<TrustedPeer> = emptyList()
    override suspend fun addPending(peer: PendingPeer) = error("no trust in this fixture")
    override suspend fun confirm(peerId: String, step: ActivationStep, proof: ByteArray) = error("no trust in this fixture")
    override suspend fun revoke(peerId: String) = error("no trust in this fixture")
    override suspend fun beginRevocation(peerId: String) = error("no trust in this fixture")
    override suspend fun endRevocation(peerId: String) = error("no trust in this fixture")
    override suspend fun markAuthenticated(peerId: String) = Unit
    override suspend fun resetIdentity() = error("no trust in this fixture")
}
