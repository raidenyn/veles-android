@file:Suppress("MissingPermission", "MagicNumber", "TooManyFunctions")

package me.nagaev.veles.sharing

import android.Manifest
import android.app.ActivityManager
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Intent
import android.content.pm.PackageManager
import android.os.ParcelUuid
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import me.nagaev.veles.permissions.PermissionsActivity
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Opt-in two-phone lifecycle cases for #120 (`-e lifecycle true -e run_id ID`). One phone is the
 * peripheral with the real [SharingService] in echo mode, the other is the central. The central needs
 * `BLUETOOTH_SCAN`, which only an external fixture manifest declares. Each role writes hashes and
 * events, never payloads, into `filesDir` and ends at the `lifecycle-stop` file or after 180 s.
 * `-e occupied N` fills N of the peripheral's eight central slots, so that a central is refused.
 */
@RunWith(AndroidJUnit4::class)
class SharingLifecyclePhysicalTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private val context get() = instrumentation.targetContext
    private val ready get() = File(context.filesDir, "lifecycle-ready")
    private val stop get() = File(context.filesDir, "lifecycle-stop")

    private fun runId(): String {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("lifecycle") == "true")
        return requireNotNull(args.getString("run_id")).also { require(it.matches(RUN_ID)) }
    }

    private fun write(name: String, data: JSONObject) {
        val file = File(context.filesDir, name)
        val temporary = File(context.filesDir, "$name.tmp")
        temporary.writeText(data.toString(2))
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    private fun stamped(kind: String): JSONObject = JSONObject().put("kind", kind)
        .put("epoch_ms", System.currentTimeMillis()).put("elapsed_ms", SystemClock.elapsedRealtime())

    private fun output(runId: String, status: String, events: List<JSONObject>): JSONObject = JSONObject().put("run_id", runId).put("status", status).put("events", JSONArray(events))

    /** Every availability change, in order, with timestamps. */
    private fun recordAvailability(events: CopyOnWriteArrayList<JSONObject>): CoroutineScope = CoroutineScope(Dispatchers.Unconfined).also { scope ->
        scope.launch {
            SharingState.availability.collect { events.add(stamped("availability").put("value", it.name)) }
        }
    }

    private fun serviceRunning(): Boolean = context.getSystemService(ActivityManager::class.java)
        .getRunningServices(100).any { it.service.className == SharingService::class.java.name }

    private fun startIntent(activity: PermissionsActivity) = activity.startService(Intent(activity, SharingService::class.java))

    private fun stopIntent(activity: PermissionsActivity) = activity.startService(Intent(activity, SharingService::class.java).setAction(SharingService.STOP))

    private fun awaitAvailability(value: SharingAvailability, millis: Long) {
        val deadline = SystemClock.elapsedRealtime() + millis
        while (SharingState.availability.value != value) {
            check(SystemClock.elapsedRealtime() < deadline) { "No $value, still ${SharingState.availability.value}" }
            Thread.sleep(50)
        }
    }

    private fun occupiedArgument(): Int {
        val value = InstrumentationRegistry.getArguments().getString("occupied") ?: "0"
        return value.toInt().also { require(it in 0..MAX_CENTRALS) }
    }

    @Test fun holdRealService() {
        val id = runId()
        val events = CopyOnWriteArrayList<JSONObject>()
        ready.delete()
        stop.delete()
        TransportMode.instrumentationEcho = true
        SyntheticTransportFixture.occupiedSlots = occupiedArgument()
        val recording = recordAvailability(events)
        var status = "ERROR"
        try {
            ActivityScenario.launch(PermissionsActivity::class.java).use { scenario ->
                scenario.onActivity { startIntent(it) }
                awaitAvailability(SharingAvailability.Advertising, 15_000)
                ready.writeText(id)
                val deadline = SystemClock.elapsedRealtime() + DEADLINE_MILLIS
                var written = 0
                while (!stop.exists() && SystemClock.elapsedRealtime() < deadline) {
                    if (events.size != written) {
                        written = events.size
                        write("lifecycle-service.json", output(id, "RUNNING", events.toList()))
                    }
                    Thread.sleep(100)
                }
                events.add(stamped("end").put("service_running", serviceRunning()))
                status = "CAPTURED"
                scenario.onActivity { stopIntent(it) }
            }
        } finally {
            recording.cancel()
            write("lifecycle-service.json", output(id, status, events.toList()))
            context.stopService(Intent(context, SharingService::class.java))
            SharingState.setEnabled(context, false)
            TransportMode.instrumentationEcho = false
            SyntheticTransportFixture.occupiedSlots = 0
            ready.delete()
        }
    }

    @Test fun stopWhileStarting() {
        val id = runId()
        val events = CopyOnWriteArrayList<JSONObject>()
        ready.delete()
        stop.delete()
        val recording = recordAvailability(events)
        var status = "FAIL"
        try {
            ActivityScenario.launch(PermissionsActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    repeat(PAIRS) {
                        startIntent(activity)
                        stopIntent(activity)
                    }
                }
                events.add(stamped("pairs_sent").put("count", PAIRS))
                val settleBy = SystemClock.elapsedRealtime() + 30_000
                // Disabled is also the initial value and the value after each stop, so require that the
                // commands ran (Starting seen), the looper is drained and no service is left.
                while (true) {
                    instrumentation.waitForIdleSync()
                    val started = events.any { it.optString("value") == SharingAvailability.Starting.name }
                    if (started && !serviceRunning() && SharingState.availability.value == SharingAvailability.Disabled) break
                    check(SystemClock.elapsedRealtime() < settleBy) { "Never settled" }
                    Thread.sleep(100)
                }
                val held = SystemClock.elapsedRealtime() + 2_000
                while (SystemClock.elapsedRealtime() < held) {
                    assertEquals(SharingAvailability.Disabled, SharingState.availability.value)
                    Thread.sleep(50)
                }
                events.add(stamped("settled"))
                write("lifecycle-stopstart.json", output(id, "HOLDING", events.toList()))
                ready.writeText(id)
                val deadline = SystemClock.elapsedRealtime() + DEADLINE_MILLIS
                while (!stop.exists() && SystemClock.elapsedRealtime() < deadline) {
                    assertEquals(SharingAvailability.Disabled, SharingState.availability.value)
                    Thread.sleep(100)
                }
                assertTrue("No stop file", stop.exists())
                events.add(stamped("final_start"))
                scenario.onActivity { startIntent(it) }
                awaitAvailability(SharingAvailability.Advertising, 15_000)
                events.add(stamped("advertising"))
                status = "PASS"
                Thread.sleep(SCAN_AFTER_START_MILLIS)
                scenario.onActivity { stopIntent(it) }
            }
        } finally {
            recording.cancel()
            write("lifecycle-stopstart.json", output(id, status, events.toList()))
            context.stopService(Intent(context, SharingService::class.java))
            SharingState.setEnabled(context, false)
            ready.delete()
        }
    }

    private fun requireScanner() = context.getSystemService(BluetoothManager::class.java).adapter.let { adapter ->
        check(context.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED) { "No BLUETOOTH_SCAN grant" }
        check(adapter != null && adapter.isEnabled) { "Bluetooth is not enabled" }
        requireNotNull(adapter.bluetoothLeScanner) { "No scanner" }
    }

    private fun scanFilter() = listOf(ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE)).build())

    private fun scanSettings() = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()

    @Test fun scanFindsNoPeripheral() {
        val id = runId()
        val events = CopyOnWriteArrayList<JSONObject>()
        val found = CountDownLatch(1)
        val failed = CountDownLatch(1)
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                events.add(stamped("scan_result").put("rssi", result.rssi))
                found.countDown()
            }

            override fun onScanFailed(errorCode: Int) {
                events.add(stamped("scan_failed").put("code", errorCode))
                failed.countDown()
                found.countDown()
            }
        }
        var status = "FAIL"
        try {
            ActivityScenario.launch(PermissionsActivity::class.java).use {
                val scanner = requireScanner()
                scanner.startScan(scanFilter(), scanSettings(), callback)
                events.add(stamped("scan_started"))
                try {
                    found.await(SCAN_SECONDS, TimeUnit.SECONDS)
                } finally {
                    scanner.stopScan(callback)
                    events.add(stamped("scan_stopped"))
                }
            }
            assertTrue("The scan failed", failed.count == 1L)
            assertTrue("A peripheral was advertising", found.count == 1L)
            status = "PASS"
        } finally {
            write("lifecycle-scan.json", output(id, status, events.toList()))
        }
    }

    private data class Signal(val kind: String, val status: Int, val extra: Int = 0, val value: ByteArray? = null)

    @Test fun holdCentralLink() {
        val id = runId()
        val events = CopyOnWriteArrayList<JSONObject>()
        val queue = LinkedBlockingQueue<Signal>()
        val discovery = CountDownLatch(1)
        var peripheral: BluetoothDevice? = null
        var gatt: BluetoothGatt? = null
        ready.delete()
        stop.delete()

        fun emit(signal: Signal) {
            val event = stamped(signal.kind).put("status", signal.status).put("extra", signal.extra)
            signal.value?.let { event.put("bytes", it.size).put("sha256", SyntheticTransportFixture.sha256Hex(it)) }
            events.add(event)
            queue.offer(signal)
        }

        fun await(kind: String, millis: Long = 10_000): Signal {
            val deadline = SystemClock.elapsedRealtime() + millis
            while (SystemClock.elapsedRealtime() < deadline) {
                val signal = queue.poll(100, TimeUnit.MILLISECONDS) ?: continue
                if (signal.kind == kind) return signal
                check(signal.kind != "connection" || signal.extra != BluetoothProfile.STATE_DISCONNECTED) { "Link lost before $kind" }
            }
            error("No $kind callback")
        }
        val scanCallback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                if (peripheral == null) {
                    peripheral = result.device
                    discovery.countDown()
                }
            }
        }
        val callback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) = emit(Signal("connection", status, newState))
            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) = emit(Signal("services", status))
            override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) = emit(Signal("mtu", status, mtu))
            override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) = emit(Signal("cccd", status))
            override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) = emit(Signal("write", status))
            override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) = emit(Signal("notification", BluetoothGatt.GATT_SUCCESS, value = value.copyOf()))
        }
        var status = "FAIL"
        try {
            ActivityScenario.launch(PermissionsActivity::class.java).use {
                val scanner = requireScanner()
                scanner.startScan(scanFilter(), scanSettings(), scanCallback)
                events.add(stamped("scan_started"))
                val discovered = discovery.await(20, TimeUnit.SECONDS)
                scanner.stopScan(scanCallback)
                assertTrue("No own-service advertiser", discovered)
                events.add(stamped("discovered"))
                val link = requireNotNull(requireNotNull(peripheral).connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE))
                gatt = link
                assertEquals(BluetoothProfile.STATE_CONNECTED, await("connection").extra)
                assertTrue(link.discoverServices())
                assertEquals(BluetoothGatt.GATT_SUCCESS, await("services").status)
                val service = requireNotNull(link.getService(SERVICE))
                val notify = requireNotNull(service.getCharacteristic(NOTIFY))
                val writer = requireNotNull(service.getCharacteristic(WRITE))
                assertTrue(link.requestMtu(517))
                assertEquals(BluetoothGatt.GATT_SUCCESS, await("mtu").status)
                assertTrue(link.setCharacteristicNotification(notify, true))
                val cccd = requireNotNull(notify.getDescriptor(CCCD))
                assertEquals(BluetoothStatusCodes.SUCCESS, link.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE))
                assertEquals(BluetoothGatt.GATT_SUCCESS, await("cccd").status)
                val request = byteArrayOf(0x80.toByte(), 1, 0, 4, 0x56, 0x45, 0x4c, 1)
                assertEquals(BluetoothStatusCodes.SUCCESS, link.writeCharacteristic(writer, request, BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE))
                val reply = requireNotNull(await("notification").value)
                assertTrue(reply.copyOfRange(4, 8).contentEquals(byteArrayOf(0x56, 0x45, 0x4c, 2)))
                events.add(stamped("exchanged"))
                write("lifecycle-central.json", output(id, "CONNECTED", events.toList()))
                ready.writeText(id)
                val deadline = SystemClock.elapsedRealtime() + DEADLINE_MILLIS
                while (!stop.exists() && SystemClock.elapsedRealtime() < deadline) {
                    val signal = queue.poll(100, TimeUnit.MILLISECONDS) ?: continue
                    if (signal.kind == "connection" && signal.extra == BluetoothProfile.STATE_DISCONNECTED) {
                        events.add(stamped("disconnected"))
                        status = "PASS"
                        break
                    }
                }
            }
        } finally {
            gatt?.disconnect()
            gatt?.close()
            write("lifecycle-central.json", output(id, status, events.toList()))
            ready.delete()
        }
    }

    private fun findPeripheral(events: MutableList<JSONObject>): BluetoothDevice {
        val discovery = CountDownLatch(1)
        var peripheral: BluetoothDevice? = null
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                if (peripheral == null) {
                    peripheral = result.device
                    discovery.countDown()
                }
            }
        }
        val scanner = requireScanner()
        scanner.startScan(scanFilter(), scanSettings(), callback)
        events.add(stamped("scan_started"))
        val discovered = discovery.await(20, TimeUnit.SECONDS)
        scanner.stopScan(callback)
        assertTrue("No own-service advertiser", discovered)
        events.add(stamped("discovered"))
        return requireNotNull(peripheral)
    }

    /** The GATT callbacks of one central link, recorded as events and awaited by kind. */
    private inner class CentralLink(private val events: MutableList<JSONObject>) {
        private val queue = LinkedBlockingQueue<Signal>()

        val callback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) = emit(Signal("connection", status, newState))
            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) = emit(Signal("services", status))
            override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) = emit(Signal("mtu", status, mtu))
            override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) = emit(Signal("cccd", status))
        }

        private fun emit(signal: Signal) {
            events.add(stamped(signal.kind).put("status", signal.status).put("extra", signal.extra))
            queue.offer(signal)
        }

        /** Null on a timeout, or when the link ends before a callback of another kind arrives. */
        fun await(kind: String, millis: Long = 10_000): Signal? {
            val deadline = SystemClock.elapsedRealtime() + millis
            while (SystemClock.elapsedRealtime() < deadline) {
                val signal = queue.poll(100, TimeUnit.MILLISECONDS) ?: continue
                if (signal.kind == kind) return signal
                if (signal.kind == "connection" && signal.extra == BluetoothProfile.STATE_DISCONNECTED) return null
            }
            return null
        }
    }

    /** Connects to the peripheral, runs [steps] and records `PASS` when they return true. */
    private fun centralCase(steps: (BluetoothGatt, CentralLink) -> Boolean) {
        val id = runId()
        val events = CopyOnWriteArrayList<JSONObject>()
        var gatt: BluetoothGatt? = null
        var status = "FAIL"
        try {
            ActivityScenario.launch(PermissionsActivity::class.java).use {
                val central = CentralLink(events)
                val link = requireNotNull(findPeripheral(events).connectGatt(context, false, central.callback, BluetoothDevice.TRANSPORT_LE))
                gatt = link
                assertEquals(BluetoothProfile.STATE_CONNECTED, requireNotNull(central.await("connection")).extra)
                if (steps(link, central)) status = "PASS"
            }
        } finally {
            write("lifecycle-central.json", output(id, status, events.toList()))
            gatt?.disconnect()
            gatt?.close()
        }
        assertEquals("PASS", status)
    }

    private fun requestLargeMtu(link: BluetoothGatt, central: CentralLink) {
        assertTrue(link.requestMtu(517))
        assertEquals(BluetoothGatt.GATT_SUCCESS, requireNotNull(central.await("mtu")).status)
    }

    @Test fun refusedCentralIsDisconnected() = centralCase { link, central ->
        assertTrue(link.discoverServices())
        assertEquals(BluetoothGatt.GATT_SUCCESS, requireNotNull(central.await("services")).status)
        val notify = requireNotNull(requireNotNull(link.getService(SERVICE)).getCharacteristic(NOTIFY))
        requestLargeMtu(link, central)
        assertTrue(link.setCharacteristicNotification(notify, true))
        val cccd = requireNotNull(notify.getDescriptor(CCCD))
        assertEquals(BluetoothStatusCodes.SUCCESS, link.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE))
        central.await("connection", REFUSAL_MILLIS)?.extra == BluetoothProfile.STATE_DISCONNECTED
    }

    @Test fun otherCentralStaysConnected() = centralCase { link, central ->
        requestLargeMtu(link, central)
        central.await("connection", OTHER_CENTRAL_MILLIS) == null
    }

    private companion object {
        val RUN_ID = Regex("[A-Za-z0-9._-]{1,64}")
        val SERVICE: UUID = SharingGattServer.SERVICE_UUID
        val WRITE: UUID = SharingGattServer.WRITE_UUID
        val NOTIFY: UUID = SharingGattServer.NOTIFY_UUID
        val CCCD: UUID = SharingGattServer.CCCD_UUID
        const val DEADLINE_MILLIS = 180_000L
        const val SCAN_SECONDS = 10L
        const val SCAN_AFTER_START_MILLIS = 20_000L
        const val PAIRS = 20
        const val MAX_CENTRALS = 8
        const val REFUSAL_MILLIS = 5_000L
        const val OTHER_CENTRAL_MILLIS = 15_000L
    }
}
