package me.nagaev.veles.sharing

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import me.nagaev.veles.R
import me.nagaev.veles.trust.TrustStatus
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SharingCardTextTest {
    private val ownLine = mapOf(
        SharingAvailability.Disabled to R.string.sharing_disabled,
        SharingAvailability.Starting to R.string.sharing_starting,
        SharingAvailability.Advertising to R.string.sharing_advertising,
        SharingAvailability.Unsupported to R.string.sharing_unsupported,
        SharingAvailability.PermissionRequired to R.string.sharing_permission,
        SharingAvailability.BluetoothOff to R.string.sharing_bluetooth_off,
        SharingAvailability.Failed to R.string.sharing_failed,
    )

    private val context get() = ApplicationProvider.getApplicationContext<Application>()

    @Test fun enabledWithDisabledShowsOnlyTheStoppedLine() {
        assertEquals(listOf(R.string.sharing_stopped), sharingCardLines(true, SharingAvailability.Disabled))
    }

    @Test fun notEnabledAndDisabledShowsOnlyTheDisabledLine() {
        assertEquals(listOf(R.string.sharing_disabled), sharingCardLines(false, SharingAvailability.Disabled))
    }

    @Test fun enabledAndFailingStatesShowTheNotRunningLineThenTheirOwn() {
        listOf(
            SharingAvailability.Unsupported,
            SharingAvailability.PermissionRequired,
            SharingAvailability.BluetoothOff,
            SharingAvailability.Failed,
        ).forEach {
            assertEquals(
                it.name,
                listOf(R.string.sharing_enabled_unavailable, ownLine.getValue(it)),
                sharingCardLines(true, it),
            )
        }
    }

    @Test fun enabledAndRunningShowOnlyTheirOwnLine() {
        assertEquals(listOf(R.string.sharing_starting), sharingCardLines(true, SharingAvailability.Starting))
        assertEquals(listOf(R.string.sharing_advertising), sharingCardLines(true, SharingAvailability.Advertising))
    }

    @Test fun notEnabledShowsOnlyTheOwnLineForEveryAvailability() {
        SharingAvailability.entries.forEach {
            assertEquals(it.name, listOf(ownLine.getValue(it)), sharingCardLines(false, it))
        }
    }

    @Test fun linesResolveToTheirExactText() {
        val expected = mapOf<Int, String>(
            R.string.sharing_title to "Desktop Sharing",
            R.string.sharing_disabled to "Off",
            R.string.sharing_starting to "Starting…",
            R.string.sharing_advertising to "On. Paired devices nearby can connect.",
            R.string.sharing_unsupported to "This phone can't share over Bluetooth.",
            R.string.sharing_permission to "The Nearby devices permission is missing.",
            R.string.sharing_bluetooth_off to "Bluetooth is off.",
            R.string.sharing_failed to "The Bluetooth service stopped.",
            R.string.sharing_enabled_unavailable to "Turned on, but not running.",
            R.string.sharing_stopped to
                "Turned on, but not running. This can happen after an app update, a restart or the system stopping the app.",
            R.string.sharing_trust_unreadable to "Paired devices can't be read. Open to fix this.",
            R.string.sharing_start to "Turn on",
            R.string.sharing_stop to "Stop sharing",
        )
        expected.forEach { (id, text) -> assertEquals(text, context.getString(id)) }
    }

    @Test fun trustLineFollowsTheStateLines() {
        listOf(false, true).forEach { enabled ->
            SharingAvailability.entries.forEach {
                val lines = sharingCardLines(enabled, it)
                assertEquals(
                    lines + R.string.sharing_trust_unreadable,
                    sharingCardLines(enabled, it, TrustStatus.RE_PAIR_REQUIRED),
                )
                assertEquals(lines, sharingCardLines(enabled, it, TrustStatus.OK))
            }
        }
    }
}
