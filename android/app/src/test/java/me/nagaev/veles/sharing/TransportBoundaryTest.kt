package me.nagaev.veles.sharing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The boundary between the transport packages and the rest of the app (#120 M8): no production OTP
 * code or data is connected to the transport. A later protected-delivery task, reviewed on its own,
 * is what connects them. Any other new entry must be reviewed and carry no OTP code or data, such as
 * the sharing-enabled flag below.
 */
internal val transportPackages = listOf("sharing", "session", "pairing", "trust", "crypto")

/** App code outside the transport packages that the transport may refer to. */
private val allowedFromTransport = listOf("R", "BuildConfig", "common.ui.TestTags", "permissions.PermissionsActivity")

/** (file, referenced name) pairs through which the rest of the app may reach the transport. */
private val allowedIntoTransport = listOf(
    "me/nagaev/veles/permissions/ui/PermissionsScreen.kt" to "sharing.SharingCard",
    // The app class hands the sharing-enabled flag to the OTP buffer; no OTP data goes to the transport.
    "me/nagaev/veles/VelesApplication.kt" to "sharing.SharingState",
    // The reviewed protected-delivery connection (OTP-14): the handler that answers a paired desktop.
    "me/nagaev/veles/delivery/OtpPullHandler.kt" to "session.ApplicationHandler",
    "me/nagaev/veles/delivery/OtpPullHandler.kt" to "session.RecordType",
    "me/nagaev/veles/delivery/OtpPullHandler.kt" to "session.SessionContext",
    "me/nagaev/veles/delivery/OtpPullHandler.kt" to "session.SessionReject",
    "me/nagaev/veles/delivery/di/DeliveryModule.kt" to "session.DeliveryRecords",
    "me/nagaev/veles/delivery/di/DeliveryModule.kt" to "session.DeliveryRecordsFactory",
    "me/nagaev/veles/delivery/di/DeliveryModule.kt" to "session.SessionEvents",
    // The reviewed push connection (OTP-15): the queue and worker per open session.
    "me/nagaev/veles/delivery/PushSession.kt" to "session.RecordSender",
    "me/nagaev/veles/delivery/PushSession.kt" to "session.RecordType",
    "me/nagaev/veles/delivery/PushSession.kt" to "session.UnpromptedApplication",
    "me/nagaev/veles/delivery/PushFanOut.kt" to "session.RecordSender",
    "me/nagaev/veles/delivery/PushFanOut.kt" to "session.SessionEvents",
    // OTP-16: the Connections UI sees device summaries and states, never an OTP.
    "me/nagaev/veles/connections/ConnectionsState.kt" to "sharing.PairingPhase",
    "me/nagaev/veles/connections/ConnectionsState.kt" to "sharing.SharingAvailability",
    "me/nagaev/veles/connections/ConnectionsState.kt" to "trust.PeerSummary",
    "me/nagaev/veles/connections/ConnectionsState.kt" to "trust.TrustStatus",
    "me/nagaev/veles/connections/ConnectionsViewModel.kt" to "sharing.DesktopSharing",
    "me/nagaev/veles/connections/ConnectionsViewModel.kt" to "sharing.PairingPhase",
    "me/nagaev/veles/connections/ConnectionsViewModel.kt" to "sharing.RemoveOutcome",
    "me/nagaev/veles/connections/ConnectionsViewModel.kt" to "trust.PeerSummary",
    "me/nagaev/veles/connections/ConnectionsViewModel.kt" to "trust.TrustException",
    "me/nagaev/veles/connections/ConnectionsViewModel.kt" to "trust.TrustStatus",
    "me/nagaev/veles/connections/ConnectionsActions.kt" to "trust.PeerSummary",
    "me/nagaev/veles/connections/ConnectionsDialogs.kt" to "trust.PeerSummary",
    "me/nagaev/veles/connections/ConnectionsRoute.kt" to "sharing.PairingPhase",
    "me/nagaev/veles/connections/ConnectionsRoute.kt" to "sharing.RecheckEffect",
    "me/nagaev/veles/connections/ConnectionsRoute.kt" to "sharing.SharingAvailability",
    "me/nagaev/veles/connections/ConnectionsScreen.kt" to "sharing.PairingPhase",
    "me/nagaev/veles/connections/ConnectionsScreen.kt" to "sharing.SharingAvailability",
    "me/nagaev/veles/connections/ConnectionsScreen.kt" to "sharing.sharingCardLines",
    "me/nagaev/veles/connections/ConnectionsScreen.kt" to "trust.PeerSummary",
    "me/nagaev/veles/connections/ConnectionsScreen.kt" to "trust.TrustState",
    "me/nagaev/veles/connections/di/ConnectionsModule.kt" to "sharing.AndroidDesktopSharing",
    "me/nagaev/veles/connections/di/ConnectionsModule.kt" to "sharing.DesktopSharing",
)

private const val APP_PACKAGE = "me.nagaev.veles"
private val reference = Regex("""me\.nagaev\.veles(?:\.[A-Za-z0-9_]+)*(?:\.\*)?""")

/** Violations in [files], keyed by path relative to the source root. Comments count: a false hit is cheap to fix. */
internal fun boundaryViolations(files: Map<String, String>): List<String> = files.flatMap { (path, text) ->
    val owner = path.removePrefix("me/nagaev/veles/").substringBefore('/')
    val inTransport = owner in transportPackages
    text.lineSequence()
        .filterNot { it.trimStart().startsWith("package ") }
        .flatMap { line -> reference.findAll(line).map { it.value } }
        .mapNotNull { name ->
            val relative = name.removePrefix(APP_PACKAGE).removePrefix(".")
            val forbidden = when {
                relative == "*" -> true
                relative.isEmpty() -> false
                inTransport ->
                    relative.substringBefore('.') !in transportPackages &&
                        allowedFromTransport.none { relative == it || relative.startsWith("$it.") }
                else ->
                    relative.substringBefore('.') in transportPackages &&
                        (path to relative) !in allowedIntoTransport
            }
            if (forbidden) "$path: $name" else null
        }
        .toList()
}

class TransportBoundaryTest {
    private val transportFile = "me/nagaev/veles/session/Sample.kt"

    @Test fun productionSourcesRespectTheBoundary() {
        val files = productionSources()
        for (name in transportPackages) {
            assertTrue("no source file of $name was scanned", files.keys.any { it.startsWith("me/nagaev/veles/$name/") })
        }
        assertEquals(emptyList<String>(), boundaryViolations(files))
    }

    @Test fun transportUsingOtpCodeIsFound() {
        for (line in listOf(
            "import me.nagaev.veles.otp.handlers.RegexMessageHandler",
            "val h = me.nagaev.veles.otp.handlers.RegexMessageHandler()",
            "import me.nagaev.veles.*",
        )) {
            assertEquals(line, 1, boundaryViolations(mapOf(transportFile to line)).size)
        }
    }

    @Test fun transportUsingSharedOtpStateIsFound() {
        val found = boundaryViolations(mapOf(transportFile to "import me.nagaev.veles.common.TestResultFlow"))
        assertEquals(listOf("$transportFile: me.nagaev.veles.common.TestResultFlow"), found)
    }

    @Test fun otpUsingTheTransportIsFound() {
        val path = "me/nagaev/veles/otp/NotificationListener.kt"
        val found = boundaryViolations(mapOf(path to "import me.nagaev.veles.sharing.SessionHost"))
        assertEquals(listOf("$path: me.nagaev.veles.sharing.SessionHost"), found)
    }

    @Test fun otherDeliveryFilesUsingTheTransportAreFound() {
        val path = "me/nagaev/veles/delivery/DesktopDeliveryCoordinator.kt"
        val found = boundaryViolations(mapOf(path to "import me.nagaev.veles.session.ApplicationHandler"))
        assertEquals(listOf("$path: me.nagaev.veles.session.ApplicationHandler"), found)
    }

    @Test fun allowedReferencesPass() {
        val transport = """
            package me.nagaev.veles.session
            import me.nagaev.veles.BuildConfig
            import me.nagaev.veles.trust.TrustState
            val title = me.nagaev.veles.R.string.sharing_title
        """.trimIndent()
        val screen = "me/nagaev/veles/permissions/ui/PermissionsScreen.kt"
        val files = mapOf(transportFile to transport, screen to "import me.nagaev.veles.sharing.SharingCard")
        assertEquals(emptyList<String>(), boundaryViolations(files))
    }

    private fun productionSources(): Map<String, String> = listOf("src/main/java", "src/release/java").flatMap { root ->
        val dir = listOf(File(root), File("app/$root")).firstOrNull { it.isDirectory } ?: throw AssertionError("missing source root $root")
        dir.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .map { it.relativeTo(dir).invariantSeparatorsPath to it.readText() }
            .toList()
    }.toMap()
}
