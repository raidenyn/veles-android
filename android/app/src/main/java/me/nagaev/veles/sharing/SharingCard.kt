package me.nagaev.veles.sharing

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import me.nagaev.veles.R
import me.nagaev.veles.common.ui.TestTags

/** Home's summary of sharing: the whole card opens Connections, where every action lives. */
@Composable
internal fun SharingCard(onOpen: () -> Unit) {
    val context = LocalContext.current
    val state by SharingState.availability.collectAsState()
    val enabled by SharingState.enabled.collectAsState()
    val trust by SharingState.trustStatus.collectAsState()
    LaunchedEffect(context) { SharingState.load(context) }
    RecheckEffect { SharingState.recheck(context) }
    Card(
        Modifier
            .fillMaxWidth()
            .padding(16.dp)
            .testTag(TestTags.SHARING_CARD)
            .clip(CardDefaults.shape)
            .clickable(onClickLabel = stringResource(R.string.connections_open), role = Role.Button, onClick = onOpen),
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.sharing_title))
                sharingCardLines(enabled, state, trust).forEach { Text(stringResource(it)) }
            }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null)
        }
    }
}
