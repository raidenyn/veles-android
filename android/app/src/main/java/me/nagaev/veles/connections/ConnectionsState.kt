package me.nagaev.veles.connections

import me.nagaev.veles.common.UiText
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.sharing.PairingPhase
import me.nagaev.veles.sharing.SharingAvailability
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustStatus

/** Everything the Connections screen draws. The pairing code is never part of it. */
internal data class ConnectionsState(
    val enabled: Boolean = false,
    val availability: SharingAvailability = SharingAvailability.Disabled,
    val trust: TrustStatus = TrustStatus.OK,
    val pairing: PairingPhase = PairingPhase.Idle,
    val devices: Devices = Devices.Loading,
    val policy: DeliveryPolicy = DeliveryPolicy.UNLOCKED_ONLY,
    /** The installation id of the device whose details are shown. */
    val detailsOf: String? = null,
    val confirm: Confirm? = null,
    val busy: Boolean = false,
    val notice: UiText? = null,
    /** Another device was refused because the connection limit is reached. */
    val deviceRefused: Boolean = false,
)

internal sealed interface Devices {
    data object Loading : Devices

    data object Unavailable : Devices

    data class Loaded(val all: List<PeerSummary>) : Devices
}

internal sealed interface Confirm {
    data class Remove(val peer: PeerSummary) : Confirm

    data object Reset : Confirm

    data object AlwaysPolicy : Confirm
}

internal val ConnectionsState.trustError: Boolean
    get() = trust != TrustStatus.OK || devices is Devices.Unavailable

internal val ConnectionsState.canPair: Boolean
    get() = availability == SharingAvailability.Advertising && !trustError

/** The one action that can solve the current problem. */
internal enum class Fix { REQUEST_PERMISSION, ENABLE_BLUETOOTH, START }

internal val ConnectionsState.fix: Fix?
    get() = when (availability) {
        SharingAvailability.PermissionRequired -> Fix.REQUEST_PERMISSION
        SharingAvailability.BluetoothOff -> Fix.ENABLE_BLUETOOTH
        SharingAvailability.Failed -> Fix.START
        SharingAvailability.Disabled -> if (enabled) Fix.START else null
        SharingAvailability.Starting,
        SharingAvailability.Advertising,
        SharingAvailability.Unsupported,
        -> null
    }

private val HIDDEN_CATEGORIES = setOf(
    Character.CONTROL,
    Character.FORMAT,
    Character.PRIVATE_USE,
    Character.UNASSIGNED,
    Character.SURROGATE,
).map(Byte::toInt).toSet()

/** A device name comes from the other device: one line, no control or direction characters. */
internal fun cleanDeviceName(label: String): String? {
    val spaced = label.replace(Regex("""\s+"""), " ")
    val kept = StringBuilder()
    spaced.codePoints()
        .filter { Character.getType(it) !in HIDDEN_CATEGORIES }
        .forEach(kept::appendCodePoint)
    return kept.toString().trim().ifEmpty { null }
}

private const val FINGERPRINT_DIGITS = 12
private const val FINGERPRINT_GROUP = 4

/** The display form of OTP2-REC-011. */
internal fun shortFingerprint(hex: String): String = hex.take(FINGERPRINT_DIGITS).uppercase().chunked(FINGERPRINT_GROUP).joinToString(" ")
