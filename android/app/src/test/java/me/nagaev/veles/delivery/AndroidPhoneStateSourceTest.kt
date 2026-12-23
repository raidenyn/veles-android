package me.nagaev.veles.delivery

import android.app.KeyguardManager
import android.content.Context
import android.os.PowerManager
import io.mockk.every
import io.mockk.mockk
import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidPhoneStateSourceTest {
    private val power = mockk<PowerManager>()
    private val keyguard = mockk<KeyguardManager>()
    private val context = mockk<Context> {
        every { getSystemService(PowerManager::class.java) } returns power
        every { getSystemService(KeyguardManager::class.java) } returns keyguard
    }

    private fun current(interactive: Boolean, keyguardLocked: Boolean, deviceLocked: Boolean): PhoneState {
        every { power.isInteractive } returns interactive
        every { keyguard.isKeyguardLocked } returns keyguardLocked
        every { keyguard.isDeviceLocked } returns deviceLocked
        return AndroidPhoneStateSource(context).current()
    }

    @Test fun `display on without a lock screen is interactive and unlocked`() {
        assertEquals(PhoneState(true, true), current(true, keyguardLocked = false, deviceLocked = false))
    }

    @Test fun `a shown lock screen counts as locked`() {
        assertEquals(PhoneState(true, false), current(true, keyguardLocked = true, deviceLocked = false))
    }

    @Test fun `a locked device counts as locked`() {
        assertEquals(PhoneState(true, false), current(true, keyguardLocked = false, deviceLocked = true))
    }

    @Test fun `display off is not interactive`() {
        assertEquals(PhoneState(false, true), current(false, keyguardLocked = false, deviceLocked = false))
    }

    @Test fun `an unreadable state counts as not interactive and locked`() {
        every { power.isInteractive } throws SecurityException()
        assertEquals(PhoneState(false, false), AndroidPhoneStateSource(context).current())
    }
}
