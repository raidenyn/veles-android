package me.nagaev.veles.connections

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.nagaev.veles.sharing.PairingPhase
import me.nagaev.veles.sharing.RecheckEffect
import me.nagaev.veles.sharing.SharingAvailability

private val NEARBY = arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE)

/** The screen with its Android parts: permission and Bluetooth requests, recheck and the secure flag. */
@Composable
internal fun ConnectionsRoute(onBack: () -> Unit, viewModel: ConnectionsViewModel = hiltViewModel()) {
    val context = LocalContext.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    var permissionBlocked by rememberSaveable { mutableStateOf(false) }

    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
        val activity = context.findActivity()
        permissionBlocked = results.any { (name, granted) ->
            !granted && activity?.shouldShowRequestPermissionRationale(name) == false
        }
        viewModel.start()
    }
    val bluetooth = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (it.resultCode == Activity.RESULT_OK) viewModel.start()
    }
    LaunchedEffect(state.availability) {
        if (state.availability != SharingAvailability.PermissionRequired) permissionBlocked = false
    }
    RecheckEffect(viewModel::recheck)

    val actions = remember(viewModel) { connectionsActions(viewModel, context, permissions) }
    val phase = state.pairing
    // The code lives only here, for as long as its window is shown.
    val code = if (phase is PairingPhase.Open) remember(phase.generation) { viewModel.code() } else null
    SecureWindow(phase is PairingPhase.Open)

    ConnectionsScreen(
        state = state,
        code = code,
        permissionBlocked = permissionBlocked,
        actions = actions,
        onFix = { fix ->
            when (fix) {
                Fix.REQUEST_PERMISSION -> if (permissionBlocked) context.openAppSettings() else permissions.launch(NEARBY)
                Fix.ENABLE_BLUETOOTH -> bluetooth.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
                Fix.START -> viewModel.start()
            }
        },
        onBack = onBack,
    )
}

/** The view model's actions, with the permission request before sharing is switched on. */
private fun connectionsActions(
    viewModel: ConnectionsViewModel,
    context: Context,
    permissions: ActivityResultLauncher<Array<String>>,
): ConnectionsActions = object : ConnectionsActions by viewModel {
    override fun setEnabled(value: Boolean) {
        val missing = NEARBY.any {
            ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED
        }
        if (value && missing) permissions.launch(NEARBY) else viewModel.setEnabled(value)
    }
}

/** Keeps screenshots and the recent-apps preview free of the code while it is shown. */
@Composable
private fun SecureWindow(secure: Boolean) {
    val context = LocalContext.current
    DisposableEffect(secure, context) {
        val window = context.findActivity()?.window
        if (secure) window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (secure) window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

private fun Context.openAppSettings() {
    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
}
