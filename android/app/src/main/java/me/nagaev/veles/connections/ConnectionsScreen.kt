@file:Suppress("TooManyFunctions") // One function per section of the screen.

package me.nagaev.veles.connections

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.nagaev.veles.R
import me.nagaev.veles.common.asString
import me.nagaev.veles.common.ui.TestTags
import me.nagaev.veles.delivery.DeliveryPolicy
import me.nagaev.veles.sharing.PairingPhase
import me.nagaev.veles.sharing.SharingAvailability
import me.nagaev.veles.sharing.sharingCardLines
import me.nagaev.veles.trust.PeerSummary
import me.nagaev.veles.trust.TrustState

private val MIN_TARGET = 48.dp
private val GUTTER = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
private const val COMPUTER = 1
private const val SECONDS_PER_MINUTE = 60
private const val MILLIS_PER_SECOND = 1_000L

@Suppress("LongParameterList") // State, the code that must stay out of it, and the callbacks.
@Composable
internal fun ConnectionsScreen(
    state: ConnectionsState,
    code: String?,
    permissionBlocked: Boolean,
    actions: ConnectionsActions,
    onFix: (Fix) -> Unit,
    onBack: () -> Unit,
) {
    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(
                onClick = onBack,
                modifier = Modifier.sizeIn(minWidth = MIN_TARGET, minHeight = MIN_TARGET).testTag(TestTags.CONNECTIONS_BACK),
            ) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.connections_back))
            }
            Heading(stringResource(R.string.connections_title))
        }
        // Outside the list, so a result is seen and announced wherever the list is scrolled to.
        Notice(state, actions)
        LazyColumn(Modifier.fillMaxSize().testTag(TestTags.CONNECTIONS_SCREEN)) {
            item { Text(stringResource(R.string.connections_intro), GUTTER) }
            sharing(state, permissionBlocked, actions, onFix)
            trustError(state, actions)
            pairing(state, code, actions)
            devices(state, actions)
            policies(state, actions)
        }
    }
    ConnectionsDialogs(state, actions)
}

@Composable
private fun Heading(text: String) {
    Text(text, GUTTER.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
private fun Notice(state: ConnectionsState, actions: ConnectionsActions) {
    if (state.busy) {
        Text(stringResource(R.string.connections_removing), GUTTER.semantics { liveRegion = LiveRegionMode.Polite })
    }
    val notice = state.notice ?: return
    Column(GUTTER) {
        Text(
            notice.asString(),
            Modifier.testTag(TestTags.CONNECTIONS_NOTICE).semantics { liveRegion = LiveRegionMode.Polite },
        )
        TextButton(onClick = actions::dismissNotice) { Text(stringResource(R.string.connections_close)) }
    }
}

private fun LazyListScope.sharing(
    state: ConnectionsState,
    permissionBlocked: Boolean,
    actions: ConnectionsActions,
    onFix: (Fix) -> Unit,
) {
    item {
        Row(
            GUTTER
                .heightIn(min = MIN_TARGET)
                .toggleable(value = state.enabled, role = Role.Switch, onValueChange = actions::setEnabled)
                .testTag(TestTags.CONNECTIONS_SWITCH),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(stringResource(R.string.connections_switch), Modifier.weight(1f).padding(end = 16.dp))
            Switch(checked = state.enabled, onCheckedChange = null)
        }
    }
    item {
        Column(GUTTER.testTag(TestTags.CONNECTIONS_STATUS).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            sharingCardLines(state.enabled, state.availability).forEach { Text(stringResource(it)) }
        }
    }
    if (state.deviceRefused) {
        item {
            Text(
                stringResource(R.string.connections_device_refused),
                GUTTER.testTag(TestTags.CONNECTIONS_REFUSED).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
    val fix = state.fix ?: return
    item {
        Button(onClick = { onFix(fix) }, modifier = GUTTER.heightIn(min = MIN_TARGET).testTag(TestTags.CONNECTIONS_FIX)) {
            Text(stringResource(fix.label(permissionBlocked)))
        }
    }
}

private fun Fix.label(permissionBlocked: Boolean): Int = when (this) {
    Fix.REQUEST_PERMISSION ->
        if (permissionBlocked) R.string.connections_fix_settings else R.string.connections_fix_permission
    Fix.ENABLE_BLUETOOTH -> R.string.connections_fix_bluetooth
    Fix.START -> R.string.connections_fix_start
}

private fun LazyListScope.trustError(state: ConnectionsState, actions: ConnectionsActions) {
    if (!state.trustError) return
    item { Heading(stringResource(R.string.connections_trust_title)) }
    item { Text(stringResource(R.string.connections_trust_body), GUTTER) }
    item {
        OutlinedButton(
            onClick = actions::askReset,
            enabled = !state.busy,
            modifier = GUTTER.heightIn(min = MIN_TARGET).testTag(TestTags.CONNECTIONS_RESET),
        ) { Text(stringResource(R.string.connections_reset)) }
    }
}

private fun LazyListScope.pairing(state: ConnectionsState, code: String?, actions: ConnectionsActions) {
    item { Heading(stringResource(R.string.connections_pair_title)) }
    when (val phase = state.pairing) {
        PairingPhase.Idle -> {
            pairButton(state, actions, R.string.connections_pair)
            if (state.availability != SharingAvailability.Advertising) {
                item { Text(stringResource(R.string.connections_pair_needs_sharing), GUTTER) }
            }
        }
        is PairingPhase.Open -> openWindow(phase, code, actions)
        PairingPhase.Finishing -> result { stringResource(R.string.connections_pair_finishing) }
        PairingPhase.Expired -> {
            result { stringResource(R.string.connections_pair_expired) }
            pairButton(state, actions, R.string.connections_pair_new_code)
        }
        PairingPhase.Failed -> {
            result { stringResource(R.string.connections_pair_failed) }
            pairButton(state, actions, R.string.connections_pair_new_code)
        }
        is PairingPhase.Paired -> {
            result { stringResource(R.string.connections_pair_done, phase.fingerprint) }
            pairButton(state, actions, R.string.connections_pair_another)
        }
    }
}

private fun LazyListScope.pairButton(state: ConnectionsState, actions: ConnectionsActions, label: Int) {
    item {
        Button(
            onClick = actions::pair,
            enabled = state.canPair,
            modifier = GUTTER.heightIn(min = MIN_TARGET).testTag(TestTags.CONNECTIONS_PAIR),
        ) { Text(stringResource(label)) }
    }
}

private fun LazyListScope.result(text: @Composable () -> String) {
    item {
        Text(text(), GUTTER.testTag(TestTags.CONNECTIONS_PAIR_RESULT).semantics { liveRegion = LiveRegionMode.Polite })
    }
}

private fun LazyListScope.openWindow(phase: PairingPhase.Open, code: String?, actions: ConnectionsActions) {
    if (code != null) {
        item {
            val spoken = code.toList().joinToString(" ")
            Text(
                code.chunked(code.length / 2).joinToString(" "),
                GUTTER.testTag(TestTags.CONNECTIONS_CODE).semantics { contentDescription = spoken },
                style = MaterialTheme.typography.displayMedium,
            )
        }
    }
    item { Text(stringResource(R.string.connections_pair_code_hint), GUTTER) }
    item {
        Text(
            stringResource(R.string.connections_pair_countdown, countdown(phase.remainingMillis)),
            GUTTER.testTag(TestTags.CONNECTIONS_COUNTDOWN),
        )
    }
    item {
        OutlinedButton(
            onClick = actions::cancelPairing,
            modifier = GUTTER.heightIn(min = MIN_TARGET).testTag(TestTags.CONNECTIONS_PAIR_CANCEL),
        ) { Text(stringResource(R.string.connections_cancel)) }
    }
}

/** Minutes and seconds, rounded up so that the last second reads 0:01. */
private fun countdown(millis: Long): String {
    val seconds = (millis + MILLIS_PER_SECOND - 1) / MILLIS_PER_SECOND
    return "${seconds / SECONDS_PER_MINUTE}:${(seconds % SECONDS_PER_MINUTE).toString().padStart(2, '0')}"
}

@Composable
internal fun deviceName(peer: PeerSummary): String = cleanDeviceName(peer.label)
    ?: stringResource(if (peer.deviceType == COMPUTER) R.string.connections_type_computer else R.string.connections_type_watch)

private fun LazyListScope.devices(state: ConnectionsState, actions: ConnectionsActions) {
    val loaded = state.devices as? Devices.Loaded ?: return
    if (loaded.all.isEmpty()) {
        item { Text(stringResource(R.string.connections_none), GUTTER) }
        return
    }
    val (connected, others) = loaded.all.partition { it.connected }
    group(R.string.connections_connected, connected, actions)
    group(R.string.connections_not_connected, others, actions)
}

private fun LazyListScope.group(title: Int, peers: List<PeerSummary>, actions: ConnectionsActions) {
    if (peers.isEmpty()) return
    item { Heading(stringResource(title)) }
    items(peers, key = { it.installationId }) { peer ->
        Column(
            Modifier
                .fillMaxWidth()
                .clickable { actions.showDetails(peer.installationId) }
                .testTag(TestTags.CONNECTIONS_DEVICE(peer.installationId))
                .heightIn(min = MIN_TARGET)
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            Text(deviceName(peer), maxLines = 1)
            if (peer.state != TrustState.ACTIVE) {
                Text(stringResource(R.string.connections_setup_unfinished), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

private fun LazyListScope.policies(state: ConnectionsState, actions: ConnectionsActions) {
    item { Heading(stringResource(R.string.connections_policy_title)) }
    items(DeliveryPolicy.entries) { policy ->
        val (label, hint) = when (policy) {
            DeliveryPolicy.UNLOCKED_ONLY ->
                R.string.connections_policy_unlocked to R.string.connections_policy_unlocked_hint
            DeliveryPolicy.DISPLAY_ON -> R.string.connections_policy_display to R.string.connections_policy_display_hint
            DeliveryPolicy.ALWAYS -> R.string.connections_policy_always to R.string.connections_policy_always_hint
        }
        Row(
            Modifier
                .fillMaxWidth()
                .selectable(selected = state.policy == policy, role = Role.RadioButton) { actions.selectPolicy(policy) }
                .testTag(TestTags.CONNECTIONS_POLICY(policy))
                .heightIn(min = MIN_TARGET)
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RadioButton(selected = state.policy == policy, onClick = null)
            Column(Modifier.padding(start = 16.dp)) {
                Text(stringResource(label))
                Text(stringResource(hint), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
