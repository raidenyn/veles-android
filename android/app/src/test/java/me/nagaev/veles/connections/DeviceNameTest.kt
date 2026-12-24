package me.nagaev.veles.connections

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DeviceNameTest {
    @Test fun cleanNameIsOneLineWithoutControls() {
        assertEquals("Chrome on PC", cleanDeviceName("  Chrome on\nPC "))
        assertEquals("evilx", cleanDeviceName("\u202Eevil\u2066x"))
    }

    @Test fun nothingPrintableIsNoName() {
        listOf("", "   ", "\u200B\u202E").forEach { assertNull(cleanDeviceName(it)) }
    }

    @Test fun shortFingerprintHasThreeGroups() {
        assertEquals("3D9F 07B2 C41A", shortFingerprint("3d9f07b2c41a" + "0".repeat(52)))
    }
}
