@file:Suppress("MissingPermission")

package me.nagaev.veles.sharing

import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import me.nagaev.veles.BuildConfig
import me.nagaev.veles.pairing.ConnectionSerials
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * All platform operations are confined to the main looper. Callbacks are generation-local: every
 * admitted link gets a [ConnectionGeneration] and the listener receives one ordered effect
 * stream for it. [send]/[close] may be called from the session host's threads; admission and the
 * platform work they trigger stay safe (the byte transport is synchronized, the pump is posted).
 */
@Suppress("TooManyFunctions") // GATT lifecycle, admission, fragmentation plumbing and session transport.
internal class SharingGattServer(
    private val context: Context,
    private val onState: (SharingAvailability) -> Unit,
    private val listener: ConnectionListener,
    /** True when a link is refused because the limit is reached; false when room is there again. */
    private val onRefused: (Boolean) -> Unit = {},
) : SessionTransport {
    private val handler = Handler(Looper.getMainLooper())
    private val transport = GattTransport(SystemClock::elapsedRealtime)
    private val ingress = IngressBudget()

    /** Copied callback values that wait for the main looper; [close] erases the ones never processed. */
    private val pendingIngress = PendingIngress(ingress)
    private val admitted = ConcurrentHashMap.newKeySet<String>()

    /** Links for which this server registered its own use; main looper only. */
    private val held = mutableSetOf<String>()

    /** Links given up without a hold while they are still up; a CCCD write from one of them ends it. */
    private val dismissed = ConcurrentHashMap.newKeySet<String>()

    /** Addresses with a queued hold. */
    private val undecided = ConcurrentHashMap.newKeySet<String>()

    /**
     * One boundary for generation transitions, send-queue admission and completion metadata:
     * [generations], [closing], [pending] and the transport's per-address state are only changed
     * while holding [stateLock], so disconnect/reconnect can never interleave with an enqueue
     * or acknowledge a record that was never admitted.
     */
    private val stateLock = Any()
    private val generations = mutableMapOf<String, ConnectionGeneration>()
    private val closing = mutableSetOf<String>()

    private data class PendingSend(val gen: ConnectionGeneration, val token: Long?)

    /** One queued outbound record and its completion token, in send order per address. */
    private val pending = mutableMapOf<String, ArrayDeque<PendingSend>>()

    /** The fragment passed to `notifyCharacteristicChanged` and awaiting its callback. */
    private data class Flight(val gen: ConnectionGeneration, val serial: Long)
    private val inflight = ConcurrentHashMap<String, Flight>()
    private val flightSerial = java.util.concurrent.atomic.AtomicLong()

    /**
     * One address's outstanding stale notification callbacks: every fragment that was passed to
     * `notifyCharacteristicChanged` for a generation that ended before its callback arrived.
     * Each entry is a callback still owed to this process, so cardinality is preserved: N ended
     * generations with a fragment in flight require N callbacks before the replacement may send
     * again. Entries older than [QUARANTINE_MILLIS] are counted as [late] and stay counted: that
     * callback can no longer be matched to a generation, so it consumes its entry and fails the
     * live link closed. The address never pumps while any entry remains, and an entry is only
     * ever consumed by an arriving callback, never by a disconnect or a sweep.
     */
    internal class StaleCallbacks {
        private val recent = ArrayDeque<Long>()
        private var late = 0

        val outstanding: Boolean get() = recent.isNotEmpty() || late > 0

        fun add(at: Long) {
            // One fragment per address is in flight at a time, so this bound is defensive: an
            // entry beyond it can never be matched and is counted as [late] from the start.
            if (recent.size >= MAX_OUTSTANDING_STALE) late += 1 else recent.addLast(at)
        }

        fun expire(now: Long) {
            while (recent.isNotEmpty() && now - recent.first() >= QUARANTINE_MILLIS) {
                recent.removeFirst()
                late += 1
            }
        }

        /** Consumes one owed callback; true only while it is still inside its quarantine. */
        fun consume(now: Long): Boolean? {
            expire(now)
            if (recent.isNotEmpty()) {
                recent.removeFirst()
                return true
            }
            if (late > 0) {
                late -= 1
                return false
            }
            return null
        }
    }

    private val stale = mutableMapOf<String, StaleCallbacks>()

    /** Peers whose malformed frame could not be queued (ingress saturated); one queued disconnect each. */
    private val overflowed = ConcurrentHashMap.newKeySet<String>()
    private val devices = mutableMapOf<String, BluetoothDevice>()
    private val subscribed = mutableSetOf<String>()
    private val connectedAt = mutableMapOf<String, Long>()
    private val ready = mutableSetOf<String>()
    private var server: BluetoothGattServer? = null

    @Volatile private var closed = false
    private val manager = context.getSystemService(BluetoothManager::class.java)
    private val notify = BluetoothGattCharacteristic(
        NOTIFY_UUID,
        BluetoothGattCharacteristic.PROPERTY_NOTIFY,
        0,
    ).apply {
        addDescriptor(
            BluetoothGattDescriptor(
                CCCD_UUID,
                BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE,
            ),
        )
    }

    /**
     * Kept from the start: while the adapter turns off the platform returns no advertiser, but the
     * advertisement stays registered when the radio remains on for scanning.
     */
    private var advertiser: BluetoothLeAdvertiser? = null
    private val advertising = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings) {
            // Not through [post], which drops work of a closed server: a success that arrives after
            // close() must still stop the advertisement this callback object started.
            handler.post {
                if (closed) stopAdvertisingQuietly() else guarded { onState(SharingAvailability.Advertising) }
            }
        }
        override fun onStartFailure(errorCode: Int) = post { onState(advertiseFailureState(errorCode)) }
    }
    private val callbacks = object : BluetoothGattServerCallback() {
        override fun onServiceAdded(status: Int, service: BluetoothGattService) = post {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                onState(SharingAvailability.Failed)
            } else {
                startAdvertising()
            }
        }
        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            val gone = status != BluetoothGatt.GATT_SUCCESS || newState == BluetoothProfile.STATE_DISCONNECTED
            // Also here, ahead of the looper: an old entry must not end the next link while the looper is late.
            if (gone) dismissed.remove(device.address)
            if (BuildConfig.DEBUG && gone) SyntheticTransportFixture.telemetry?.linkEnded(device.address)
            post {
                if (gone) {
                    // Again: a refusal that was still queued may have added the entry.
                    dismissed.remove(device.address)
                    remove(device.address)
                } else if (newState == BluetoothProfile.STATE_CONNECTED) {
                    admitLink(device)
                }
            }
        }
        override fun onMtuChanged(device: BluetoothDevice, mtu: Int) = post {
            if (BuildConfig.DEBUG && device.address in admitted) SyntheticTransportFixture.telemetry?.mtu(device.address, mtu)
            if (!transport.setMtu(device.address, mtu)) {
                disconnect(device.address)
            } else {
                ready.add(device.address)
            }
        }
        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray,
        ) {
            if (BuildConfig.DEBUG) reportFragmentReceived(device.address, value)
            // Never copy an oversized value. On the write characteristic it is a malformed frame
            // (OTP2-GAT-010) and must discard the peer's partial transactions in arrival order; any other
            // operation is rejected exactly like a normal invalid operation, without touching the transport.
            if (value.size > GattTransport.ATTRIBUTE_VALUE_MAX) {
                val valid = isRecordWrite(characteristic, preparedWrite, responseNeeded, offset)
                if (valid) postMalformed(device) else postUnsupported(device, requestId, responseNeeded)
                return
            }
            val arrival = synchronized(stateLock) { generations[device.address] }
            postValue(device, value, trackReceived = BuildConfig.DEBUG && SyntheticTransportFixture.telemetry != null) { copy, admission ->
                val id = device.address
                val validOperation = isRecordWrite(characteristic, preparedWrite, responseNeeded, offset)
                if (!validOperation || id !in ready || id !in subscribed) {
                    rejectFragment(device, requestId, responseNeeded, copy)
                    false
                } else {
                    receiveFragment(id, arrival, copy, admission)
                }
            }
        }
        override fun onCharacteristicReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            characteristic: BluetoothGattCharacteristic,
        ) = post {
            server?.sendResponse(device, requestId, BluetoothGatt.GATT_READ_NOT_PERMITTED, offset, null)
            Unit
        }

        override fun onDescriptorReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            descriptor: BluetoothGattDescriptor,
        ) = post {
            val valid = descriptor.uuid == CCCD_UUID && offset == 0
            server?.sendResponse(
                device,
                requestId,
                if (valid) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_INVALID_OFFSET,
                0,
                if (valid && device.address in subscribed) {
                    BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                } else {
                    BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
                },
            )
        }
        override fun onDescriptorWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray,
        ) {
            // A central that was turned away is no longer admitted, so postValue would ignore it.
            if (dismissed.remove(device.address)) {
                post { endDismissed(device) }
                return
            }
            holdLater(device)
            // A value too long for this descriptor is not copied; it is still a use of the link and is rejected.
            postValue(device, value.takeIf { it.size <= 2 } ?: ByteArray(0)) { copy, _ ->
                if (!holdUnlessDismissed(device)) return@postValue false
                val valid = descriptor.uuid == CCCD_UUID &&
                    descriptor.characteristic.uuid == NOTIFY_UUID &&
                    !preparedWrite &&
                    offset == 0 &&
                    device.address in ready &&
                    (
                        copy.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) ||
                            copy.contentEquals(BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE)
                        )
                if (valid) applySubscription(device.address, copy)
                if (responseNeeded) {
                    server?.sendResponse(
                        device,
                        requestId,
                        if (valid) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED,
                        0,
                        null,
                    )
                }
                false
            }
        }
        override fun onExecuteWrite(device: BluetoothDevice, requestId: Int, execute: Boolean) = post {
            server?.sendResponse(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null)
            Unit
        }
        override fun onNotificationSent(device: BluetoothDevice, status: Int) {
            // The raw arrival binds the callback to the fragment (and so the generation) that was
            // passed to notifyCharacteristicChanged; the looper hop must not re-resolve either.
            if (BuildConfig.DEBUG) SyntheticTransportFixture.telemetry?.callbackSeen(device.address, status, closed)
            onNotificationSentOnMain(device, status, inflight[device.address])
        }
        private fun onNotificationSentOnMain(device: BluetoothDevice, status: Int, flight: Flight?) = post {
            if (BuildConfig.DEBUG) SyntheticTransportFixture.telemetry?.callback(device.address, status)
            val id = device.address
            val now = SystemClock.elapsedRealtime()
            val outcome = synchronized(stateLock) { resolveNotificationLocked(id, status, flight, now) }
            when (outcome) {
                // Keep this link's flight: remove() then counts its outstanding callback, so a
                // delayed ack for the closed replacement can never acknowledge the next
                // generation's fragment. A callback inside its quarantine releases the pump; one
                // that arrived too late fails the link closed.
                is NotificationOutcome.Owed -> if (outcome.inQuarantine) pump(id) else disconnect(id)
                NotificationOutcome.Ignored -> Unit
                NotificationOutcome.Failed -> disconnect(id)
                is NotificationOutcome.Acknowledged -> {
                    val record = outcome.completed
                    if (record?.token != null) listener.onSendComplete(record.gen, record.token, true)
                    pump(id)
                    finishCloseIfDrained(id)
                }
            }
        }
    }
    private val sweep = object : Runnable {
        override fun run() {
            post {
                transport.expire().forEach(::disconnect)
                connectedAt.filter { (id, at) ->
                    (id !in ready || id !in subscribed) && SystemClock.elapsedRealtime() - at >= 5000
                }
                    .keys.toList().forEach(::disconnect)
                // An outstanding stale callback is never forgotten by the sweep: an entry that
                // ages out is still owed and now also ambiguous, so the address keeps its pump
                // fenced until callbacks actually arrive (fail closed, never complete).
                synchronized(stateLock) {
                    val now = SystemClock.elapsedRealtime()
                    stale.values.forEach { it.expire(now) }
                    stale.keys.filter { !stale.getValue(it).outstanding }.forEach(stale::remove)
                }
                handler.postDelayed(this, 1000)
            }
        }
    }

    /** What one notification callback means for its address, decided under [stateLock]. */
    private sealed interface NotificationOutcome {
        /** The callback was owed by an ended generation. */
        data class Owed(val inQuarantine: Boolean) : NotificationOutcome
        data object Ignored : NotificationOutcome
        data object Failed : NotificationOutcome

        /** The live fragment was acknowledged; [completed] is set when it ended its record. */
        data class Acknowledged(val completed: PendingSend?) : NotificationOutcome
    }

    /** Consumes the callback's bookkeeping; the caller holds [stateLock]. */
    private fun resolveNotificationLocked(id: String, status: Int, flight: Flight?, now: Long): NotificationOutcome {
        // One owed callback per ended generation. While any is outstanding the pump stays
        // fenced, so a callback arriving here can never be mistaken for the live
        // fragment's acknowledgement: it consumes exactly one owed callback instead.
        val owed = stale[id]?.consume(now)
        if (owed != null) return NotificationOutcome.Owed(owed)
        if (flight != null) return resolveFlightLocked(id, status, flight)
        // No fenced notification owns this address: a success acknowledges
        // nothing, while a failure still fails the current link closed.
        return if (status == BluetoothGatt.GATT_SUCCESS) NotificationOutcome.Ignored else NotificationOutcome.Failed
    }

    /** Resolves a callback bound to [flight]; the caller holds [stateLock]. */
    private fun resolveFlightLocked(id: String, status: Int, flight: Flight): NotificationOutcome {
        // A duplicate callback, or one bound to a superseded fragment.
        if (inflight[id] !== flight || generations[id] != flight.gen) return NotificationOutcome.Ignored
        inflight.remove(id)
        if (status != BluetoothGatt.GATT_SUCCESS) return NotificationOutcome.Failed
        val completed = if (transport.notificationComplete(id, true)) completedRecordLocked(id) else null
        return NotificationOutcome.Acknowledged(completed)
    }

    private fun admitLink(device: BluetoothDevice) {
        val id = device.address
        // Repeated STATE_CONNECTED for a healthy admitted link: not a capacity refusal, so
        // it must neither cancel the link nor reset its setup state (#120 M3).
        if (id in admitted) return
        overflowed.remove(id) // a stale entry must never outlive the link it was raised for
        val serial = ConnectionSerials.next()
        val occupied = if (BuildConfig.DEBUG) SyntheticTransportFixture.occupiedSlots else 0
        if (!transport.connect(id, occupied)) {
            server?.cancelConnection(device)
            dismissed.add(id)
            onRefused(true)
            return
        }
        dismissed.remove(id)
        devices[id] = device
        admitted.add(id)
        if (BuildConfig.DEBUG) SyntheticTransportFixture.telemetry?.connected(id)
        connectedAt[id] = SystemClock.elapsedRealtime()
        val gen = ConnectionGeneration(id, serial)
        synchronized(stateLock) { generations[id] = gen }
        listener.onConnected(gen)
    }

    /**
     * Registers this server's use of the link. The central opened it, so Android ignores `cancelConnection` and
     * `close` until the server registers its own use. Centrals of other apps reach this server too, so nothing
     * may call this before the central used the Veles service.
     */
    private fun holdLink(device: BluetoothDevice) {
        val id = device.address
        if (id in admitted && held.add(id)) server?.connect(device, false)
    }

    /** Ends a central that was turned away before it had a hold, so the cancel reaches it. */
    private fun endDismissed(device: BluetoothDevice) {
        server?.connect(device, false)
        server?.cancelConnection(device)
    }

    /**
     * Queues the hold ahead of the write itself. It runs after an admission or refusal that the looper still owes,
     * and before a disconnect that the ingress limit queues, also when the write is then dropped. [undecided]
     * keeps it to one entry per address, however often the central writes.
     */
    private fun holdLater(device: BluetoothDevice) {
        if (!undecided.add(device.address)) return
        post {
            undecided.remove(device.address)
            holdUnlessDismissed(device)
        }
    }

    /** Holds the link for a CCCD write that is about to be handled; false when the link was given up meanwhile. */
    private fun holdUnlessDismissed(device: BluetoothDevice): Boolean {
        if (dismissed.remove(device.address)) {
            endDismissed(device)
            return false
        }
        holdLink(device)
        return true
    }

    /** Applies a validated CCCD value: a repeated enable changes nothing, a disable ends the link. */
    private fun applySubscription(id: String, value: ByteArray) {
        if (!value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)) {
            disconnect(id)
        } else if (subscribed.add(id) && BuildConfig.DEBUG) {
            SyntheticTransportFixture.telemetry?.subscribed(id)
            scheduleSyntheticPush(id)
        }
    }

    /** The only write operation that may carry a record fragment. */
    private fun isRecordWrite(
        characteristic: BluetoothGattCharacteristic,
        preparedWrite: Boolean,
        responseNeeded: Boolean,
        offset: Int,
    ): Boolean = characteristic.uuid == WRITE_UUID && !preparedWrite && !responseNeeded && offset == 0

    /** Answers a fragment that came by an invalid operation or before the link was ready. */
    private fun rejectFragment(device: BluetoothDevice, requestId: Int, responseNeeded: Boolean, copy: ByteArray) {
        if (BuildConfig.DEBUG) reportFragment(device.address, "fragment_rejected", "invalid_operation_or_not_ready", copy)
        if (responseNeeded) server?.sendResponse(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null)
    }

    /** Feeds one fragment to the transport; true when a completed record took over [admission]. */
    private fun receiveFragment(id: String, arrival: ConnectionGeneration?, copy: ByteArray, admission: RecordAdmission): Boolean {
        if (arrival == null || synchronized(stateLock) { generations[id] } != arrival) {
            // An ended generation's queued fragment must never seed the next link's parser.
            if (BuildConfig.DEBUG) {
                SyntheticTransportFixture.telemetry?.inbound(id, "fragment_dropped", "stale_generation", copy.size, null)
            }
            return false
        }
        val result = transport.receive(id, copy)
        if (BuildConfig.DEBUG) reportFragment(id, "fragment_processed", result.diagnostic, copy)
        if (result.disconnect) disconnect(id)
        val record = result.record ?: return false
        return delegateRecord(arrival, record, admission)
    }

    /** Hands a copy of [record] to the listener while [arrival] is live; erases the transport's buffer. */
    private fun delegateRecord(arrival: ConnectionGeneration, record: ByteArray, admission: RecordAdmission): Boolean {
        val id = arrival.address
        val digest = if (BuildConfig.DEBUG) SyntheticTransportFixture.sha256Hex(record) else null
        if (BuildConfig.DEBUG) {
            SyntheticTransportFixture.telemetry?.inbound(id, "record_complete", null, record.size, digest)
        }
        // The callee owns a copy plus the ingress admission; the transport's
        // reassembled buffer is erased here.
        val owned = record.copyOf()
        record.fill(0)
        if (synchronized(stateLock) { generations[id] } != arrival) {
            owned.fill(0)
            return false
        }
        listener.onRecord(arrival, owned, admission)
        if (BuildConfig.DEBUG) {
            SyntheticTransportFixture.telemetry?.inbound(id, "record_delegated", null, owned.size, digest)
        }
        return true
    }

    /** Debug evidence only: callers guard it with [BuildConfig.DEBUG]. */
    private fun reportFragment(id: String, kind: String, label: String, value: ByteArray) {
        SyntheticTransportFixture.telemetry?.inbound(id, kind, label, value.size, SyntheticTransportFixture.sha256Hex(value))
    }

    /** Debug evidence only: callers guard it with [BuildConfig.DEBUG]. An oversized value is not hashed. */
    private fun reportFragmentReceived(id: String, value: ByteArray) {
        val telemetry = SyntheticTransportFixture.telemetry ?: return
        telemetry.arrived(id)
        val header = if (value.size >= GattTransport.HEADER) {
            val index = value[0].toInt() and FRAME_INDEX_MASK
            val final = value[0].toInt() and FRAME_FINAL_FLAG != 0
            val transaction = value[1].toInt() and BYTE_MASK
            "index=$index;final=$final;transaction=$transaction"
        } else {
            "short"
        }
        val hash = if (value.size <= GattTransport.ATTRIBUTE_VALUE_MAX) SyntheticTransportFixture.sha256Hex(value) else null
        telemetry.inbound(id, "fragment_received", header, value.size, hash)
    }

    fun start() {
        check(Looper.myLooper() == Looper.getMainLooper())
        guarded(::open)
        if (!closed) handler.postDelayed(sweep, 1000)
    }

    private fun open() {
        server = manager.openGattServer(context, callbacks)
        val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY).apply {
            addCharacteristic(
                BluetoothGattCharacteristic(
                    WRITE_UUID,
                    BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
                    BluetoothGattCharacteristic.PERMISSION_WRITE,
                ),
            )
            addCharacteristic(notify)
        }
        if (server?.addService(service) != true) onState(SharingAvailability.Failed)
    }

    private fun startAdvertising() {
        val advertising = manager.adapter?.bluetoothLeAdvertiser
        advertiser = advertising
        if (advertising == null) {
            onState(SharingAvailability.Unsupported)
        } else {
            advertising.startAdvertising(
                AdvertiseSettings.Builder().setConnectable(true).setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY).build(),
                AdvertiseData.Builder().addServiceUuid(ParcelUuid(SERVICE_UUID)).build(),
                this.advertising,
            )
        }
    }

    /**
     * Debug fixture only (opt-in through [SyntheticTransportFixture.unsolicitedAfterMillis]): one deterministic,
     * unsolicited record per subscription, for background-delivery validation. Evidence keeps hashes only.
     */
    private fun scheduleSyntheticPush(id: String) {
        val delay = SyntheticTransportFixture.unsolicitedAfterMillis ?: return
        val subscribedAt = System.currentTimeMillis()
        handler.postDelayed({
            if (id !in subscribed) return@postDelayed
            val record = SyntheticTransportFixture.unsolicited()
            val queued = synchronized(stateLock) {
                val gen = generations[id]
                if (gen != null && transport.enqueue(id, record)) {
                    pending.getOrPut(id) { ArrayDeque() }.addLast(PendingSend(gen, null))
                    true
                } else {
                    false
                }
            }
            SyntheticTransportFixture.unsolicitedEvidence.add(
                SyntheticTransportFixture.Unsolicited(
                    peer = SyntheticTransportFixture.sha256Hex(id.toByteArray()).take(PEER_HASH_CHARS),
                    subscribedAtMillis = subscribedAt,
                    firedAtMillis = System.currentTimeMillis(),
                    delayMillis = delay,
                    queued = queued,
                    bytes = record.size,
                    sha256 = SyntheticTransportFixture.sha256Hex(record),
                ),
            )
            record.fill(0)
            if (queued) post { pump(id) }
        }, delay)
    }

    private fun pump(id: String) {
        val device = devices[id] ?: return
        val request = synchronized(stateLock) {
            if (id !in subscribed || stale[id]?.outstanding == true) return
            val gen = generations[id]
            val fragment = gen?.let { transport.nextFragment(id) }
            if (gen == null || fragment == null) return
            val flight = Flight(gen, flightSerial.incrementAndGet())
            inflight[id] = flight
            flight to fragment
        }
        val code = server?.notifyCharacteristicChanged(device, notify, false, request.second)
        if (BuildConfig.DEBUG && code != null) {
            SyntheticTransportFixture.telemetry?.notifyResult(id, request.second.size, code)
        }
        if (code != BluetoothStatusCodes.SUCCESS) {
            inflight.remove(id, request.first)
            disconnect(id)
        }
    }

    /**
     * Admission only: the record is queued and the pump is posted, so the caller (the session
     * host, possibly off the main looper) gets a synchronous answer and never owns the bytes.
     * Generation validation, enqueue and token insertion happen under one lock, so a disconnect
     * cannot interleave and the pump cannot complete a record before its token is registered.
     */
    override fun send(gen: ConnectionGeneration, bytes: ByteArray, token: Long?): Boolean {
        var refusal: String? = null
        val queued = synchronized(stateLock) {
            when {
                closed || generations[gen.address] != gen || gen.address in closing -> false
                transport.enqueue(gen.address, bytes) -> {
                    pending.getOrPut(gen.address) { ArrayDeque() }.addLast(PendingSend(gen, token))
                    true
                }
                else -> {
                    refusal = transport.enqueueRefusalReason(gen.address, bytes.size)
                    false
                }
            }
        }
        if (BuildConfig.DEBUG) {
            SyntheticTransportFixture.telemetry?.inbound(
                gen.address,
                "reply_queue",
                if (queued) "accepted" else refusal ?: "stale_generation",
                bytes.size,
                SyntheticTransportFixture.sha256Hex(bytes),
            )
        }
        if (!queued) return false
        post { pump(gen.address) }
        return true
    }

    /** Ordered terminal policy: queue flush first, then the cancelled link (design D4). */
    override fun close(gen: ConnectionGeneration) {
        val current = synchronized(stateLock) {
            if (closed || generations[gen.address] != gen) {
                false
            } else {
                closing.add(gen.address)
                true
            }
        }
        if (!current) return
        post {
            if (synchronized(stateLock) { generations[gen.address] } != gen) return@post
            pump(gen.address)
            finishCloseIfDrained(gen.address)
        }
    }

    /** Pops the record whose last fragment was just acknowledged; the caller holds [stateLock]. */
    private fun completedRecordLocked(id: String): PendingSend? {
        val queue = pending[id] ?: return null
        val entry = queue.removeFirstOrNull() ?: return null
        if (queue.isEmpty()) pending.remove(id)
        return if (generations[id] == entry.gen) entry else null
    }

    private fun finishCloseIfDrained(id: String) {
        val drained = synchronized(stateLock) {
            if (id !in closing) {
                false
            } else {
                id !in subscribed || pending[id].isNullOrEmpty()
            }
        }
        if (drained) disconnect(id)
    }

    private fun post(block: () -> Unit) {
        handler.post {
            if (!closed) guarded(block)
        }
    }

    @Suppress("TooGenericExceptionCaught", "SwallowedException") // A stack failure ends sharing only.
    private fun guarded(block: () -> Unit) {
        try {
            block()
        } catch (_: SecurityException) {
            onState(SharingAvailability.PermissionRequired)
        } catch (_: RuntimeException) {
            onState(SharingAvailability.Failed)
        }
    }

    /** Stops this server's own advertisement; the adapter may be off or the permission revoked. */
    private fun stopAdvertisingQuietly() {
        quietly { advertiser?.stopAdvertising(advertising) }
    }

    /** A cleanup call: a stack that throws must not stop the rest of the close or end the process. */
    @Suppress("TooGenericExceptionCaught", "SwallowedException") // Local state is erased either way.
    private inline fun quietly(block: () -> Unit) {
        try {
            block()
        } catch (_: RuntimeException) {
            /* Permission revoked, adapter off or a failing stack. */
        }
    }

    /**
     * Copies [value] under one ingress slot. The [RecordAdmission] is released here unless the
     * block transfers it to a record's owner (returns true), so queued engine work stays bounded.
     */
    private fun postValue(
        device: BluetoothDevice,
        value: ByteArray,
        trackReceived: Boolean = false,
        block: (ByteArray, RecordAdmission) -> Boolean,
    ) {
        val id = device.address
        if (closed) {
            if (BuildConfig.DEBUG && trackReceived) {
                SyntheticTransportFixture.telemetry?.inbound(id, "fragment_dropped", "server_closed", value.size, null)
            }
            return
        }
        if (id !in admitted || id in overflowed) {
            if (BuildConfig.DEBUG) {
                SyntheticTransportFixture.telemetry?.inbound(
                    id,
                    "fragment_dropped",
                    "not_admitted_or_overflowed",
                    value.size,
                    null,
                )
            }
            return
        }
        when (val admitted = pendingIngress.admit(id, value, trackReceived)) {
            PendingIngress.Admission.Closed -> {
                if (BuildConfig.DEBUG && trackReceived) {
                    SyntheticTransportFixture.telemetry?.inbound(id, "fragment_dropped", "server_closed", value.size, null)
                }
            }
            PendingIngress.Admission.OverLimit -> {
                if (BuildConfig.DEBUG) {
                    SyntheticTransportFixture.telemetry?.inbound(id, "fragment_dropped", "ingress_limit", value.size, null)
                }
                // The refused frame might be malformed (e.g. 183 bytes at MTU 185, or under 4 bytes); dropping it
                // silently would let an old partial complete across it. Fail the peer closed instead. A dropped
                // VALID frame loses its record and the session anyway (OTP2-ENC-004), so this only turns that
                // silent loss into a bounded disconnect. No payload is copied for a refused admission.
                failClosed(id)
            }
            is PendingIngress.Admission.Accepted -> process(admitted.entry, block)
        }
    }

    /** Runs [block] on the main looper unless [close] discards the entry first. */
    private fun process(entry: PendingIngress.Entry, block: (ByteArray, RecordAdmission) -> Boolean) {
        post {
            if (!pendingIngress.take(entry)) return@post
            var handedOff = false
            try {
                handedOff = block(entry.bytes, entry.admission)
            } finally {
                entry.bytes.fill(0)
                if (!handedOff) entry.admission.release()
            }
        }
    }

    /**
     * Carries no data: one bounded ingress slot per pending discard. If the peer already has the maximum
     * number of callbacks pending the discard cannot be queued, and dropping it would let an old partial
     * complete across the malformed frame; so the peer fails closed with at most ONE queued disconnect,
     * queued ahead of every later frame (later frames from an overflowed peer are refused at arrival).
     */
    private fun postMalformed(device: BluetoothDevice) {
        val id = device.address
        val gen = synchronized(stateLock) { generations[id] }
        if (BuildConfig.DEBUG) SyntheticTransportFixture.telemetry?.inbound(id, "fragment_rejected", "oversized", 0, null)
        if (id !in admitted || id in overflowed) return
        if (!ingress.acquire(id)) {
            failClosed(id)
            return
        }
        post {
            try {
                // An empty frame is below the 4-byte header, i.e. malformed: receive() discards this peer's
                // partial transactions (OTP2-GAT-011) and delivers nothing. A stale generation's discard
                // must not touch the next link's parser.
                if (gen != null && synchronized(stateLock) { generations[id] } == gen) {
                    transport.receive(id, ByteArray(0))
                }
            } finally {
                ingress.release(id)
            }
        }
    }

    /** At most ONE queued disconnect per peer (`overflowed`), ahead of every later frame; later frames are refused at arrival. */
    private fun failClosed(id: String) {
        if (overflowed.add(id)) post { disconnect(id) }
    }

    /** Oversized value on an invalid operation: answer like any invalid operation, never copy the value. */
    private fun postUnsupported(device: BluetoothDevice, requestId: Int, responseNeeded: Boolean) {
        val id = device.address
        if (!responseNeeded || id !in admitted || id in overflowed || !ingress.acquire(id)) return
        post {
            try {
                server?.sendResponse(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null)
            } finally {
                ingress.release(id)
            }
        }
    }

    private fun remove(id: String) {
        if (BuildConfig.DEBUG && id in admitted) SyntheticTransportFixture.telemetry?.disconnected(id)
        val (gen, dropped) = synchronized(stateLock) {
            val removed = generations.remove(id)
            closing.remove(id)
            // Every fragment in flight when its generation ends is one callback this process is
            // still owed; count it before the transport forgets the queue.
            inflight.remove(id)?.let { stale.getOrPut(id) { StaleCallbacks() }.add(SystemClock.elapsedRealtime()) }
            transport.disconnect(id)
            removed to pending.remove(id)?.toList().orEmpty()
        }
        // Pending tokens are reported below, after the transport state is gone.
        if (admitted.remove(id)) onRefused(false)
        held.remove(id)
        overflowed.remove(id)
        devices.remove(id)
        subscribed.remove(id)
        connectedAt.remove(id)
        ready.remove(id)
        // Every queued record of the ended generation is a lost send: report tokened ones.
        dropped.forEach { record ->
            if (record.gen == gen && record.token != null) listener.onSendComplete(record.gen, record.token, false)
        }
        if (gen != null) listener.onDisconnected(gen)
    }
    private fun disconnect(id: String) {
        val device = devices[id]
        val wasHeld = id in held
        remove(id)
        if (device != null) {
            server?.cancelConnection(device)
            if (!wasHeld) dismissed.add(id)
        }
    }
    fun close() {
        closed = true
        handler.removeCallbacksAndMessages(null)
        val dropped = pendingIngress.close()
        if (BuildConfig.DEBUG) {
            dropped.forEach { queued ->
                SyntheticTransportFixture.telemetry?.inbound(queued.id, "fragment_dropped", "server_closed", queued.size, null)
            }
        }
        admitted.clear()
        onRefused(false)
        overflowed.clear()
        handler.removeCallbacksAndMessages(null)
        stopAdvertisingQuietly()
        devices.keys.toList().forEach { id -> quietly { disconnect(id) } }
        dismissed.clear()
        undecided.clear()
        synchronized(stateLock) {
            pending.clear()
            inflight.clear()
            stale.clear()
        }
        transport.clear()
        quietly { server?.clearServices() }
        quietly { server?.close() }
        server = null
    }

    companion object {
        private const val FRAME_INDEX_MASK = 127
        private const val FRAME_FINAL_FLAG = 128
        private const val BYTE_MASK = 255
        val SERVICE_UUID: UUID = UUID.fromString("8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51")
        val WRITE_UUID: UUID = UUID.fromString("8e400001-8f3c-4d1a-b64a-8e3c9b0d2a51")
        val NOTIFY_UUID: UUID = UUID.fromString("8e400002-8f3c-4d1a-b64a-8e3c9b0d2a51")
        val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private const val PEER_HASH_CHARS = 8

        /** How long a disconnected link's last notification may keep the replacement fenced. */
        private const val QUARANTINE_MILLIS = 1_000L

        /** Defensive cap on remembered unmatched callbacks per address; excess is immediately ambiguous. */
        private const val MAX_OUTSTANDING_STALE = 8
    }
}

/**
 * The real advertising result is the capability signal: only a controller that reports the
 * feature as unsupported is `Unsupported`. Every other code (including vendor codes) is a
 * non-capability failure that keeps the transport's `Failed` outcome.
 */
internal fun advertiseFailureState(errorCode: Int): SharingAvailability = when (errorCode) {
    AdvertiseCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED -> SharingAvailability.Unsupported
    else -> SharingAvailability.Failed
}
