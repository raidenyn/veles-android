package me.nagaev.veles.connections

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import me.nagaev.veles.R
import me.nagaev.veles.common.ui.TestTags
import me.nagaev.veles.trust.PeerSummary
import java.text.DateFormat
import java.util.Date

@Composable
internal fun ConnectionsDialogs(state: ConnectionsState, actions: ConnectionsActions) {
    when (val confirm = state.confirm) {
        is Confirm.Remove -> RemoveDialog(confirm.peer, actions)
        Confirm.Reset -> ConfirmDialog(
            title = stringResource(R.string.connections_reset_title),
            body = listOf(stringResource(R.string.connections_reset_body)),
            action = stringResource(R.string.connections_reset),
            actions = actions,
        )
        Confirm.AlwaysPolicy -> ConfirmDialog(
            title = stringResource(R.string.connections_policy_always_title),
            body = listOf(stringResource(R.string.connections_policy_always_body)),
            action = stringResource(R.string.connections_policy_always_confirm),
            actions = actions,
        )
        null -> {
            val devices = state.devices as? Devices.Loaded ?: return
            devices.all.firstOrNull { it.installationId == state.detailsOf }?.let { DetailsDialog(it, state.busy, actions) }
        }
    }
}

@Composable
private fun RemoveDialog(peer: PeerSummary, actions: ConnectionsActions) {
    ConfirmDialog(
        title = stringResource(R.string.connections_remove_title, deviceName(peer)),
        body = listOfNotNull(
            stringResource(R.string.connections_remove_body, shortFingerprint(peer.fingerprint)),
            if (peer.connected) stringResource(R.string.connections_remove_body_connected) else null,
        ),
        action = stringResource(R.string.connections_remove),
        actions = actions,
    )
}

@Composable
private fun ConfirmDialog(title: String, body: List<String>, action: String, actions: ConnectionsActions) {
    AlertDialog(
        onDismissRequest = actions::cancelConfirm,
        title = { Text(title) },
        text = { Column(Modifier.verticalScroll(rememberScrollState())) { body.forEach { Text(it) } } },
        confirmButton = {
            TextButton(onClick = actions::confirm, modifier = Modifier.testTag(TestTags.CONNECTIONS_CONFIRM)) {
                Text(action)
            }
        },
        dismissButton = {
            TextButton(onClick = actions::cancelConfirm, modifier = Modifier.testTag(TestTags.CONNECTIONS_CONFIRM_CANCEL)) {
                Text(stringResource(R.string.connections_cancel))
            }
        },
    )
}

@Composable
private fun DetailsDialog(peer: PeerSummary, busy: Boolean, actions: ConnectionsActions) {
    val format = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
    val type = stringResource(
        if (peer.deviceType == 1) R.string.connections_type_computer else R.string.connections_type_watch,
    )
    val rows = listOf(
        R.string.connections_type to type,
        R.string.connections_status to stringResource(
            if (peer.connected) R.string.connections_connected else R.string.connections_not_connected,
        ),
        R.string.connections_fingerprint to shortFingerprint(peer.fingerprint),
        R.string.connections_paired_at to format.format(Date(peer.createdAtMillis)),
        R.string.connections_last_seen to
            (peer.lastSeenMillis?.let { format.format(Date(it)) } ?: stringResource(R.string.connections_never)),
    )
    AlertDialog(
        onDismissRequest = { actions.showDetails(null) },
        modifier = Modifier.testTag(TestTags.CONNECTIONS_DETAILS),
        title = { Text(deviceName(peer)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                rows.forEach { (label, value) -> Text("${stringResource(label)}: $value") }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { actions.askRemove(peer) },
                enabled = !busy,
                modifier = Modifier.testTag(TestTags.CONNECTIONS_REMOVE),
            ) { Text(stringResource(R.string.connections_remove)) }
        },
        dismissButton = {
            TextButton(onClick = { actions.showDetails(null) }) { Text(stringResource(R.string.connections_close)) }
        },
    )
}
