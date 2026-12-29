package com.slopus.happy.ui.connection

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.location.AndroidDeviceLocation
import com.slopus.happy.location.PersonEnvironment
import com.slopus.happy.location.ProfileLocation
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.page
import com.slopus.happy.ui.settings.SettingsCard
import com.slopus.happy.ui.settings.SettingsEntry
import com.slopus.happy.ui.settings.SettingsSection
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** Whether this phone shares its location with [connectionId]'s server, and whether the person's profile there shows it. */
@Serializable data class LocationSettingsRoute(val connectionId: String)

object LocationSettingsTags {
    const val ROW = "settings.location"
    const val SHARE = "location.share"
    const val SHARE_SWITCH = "location.share.switch"
    const val DENIED = "location.denied"
    const val PROFILE = "location.profile"
    const val PROFILE_SWITCH = "location.profile.switch"
}

internal fun NavGraphBuilder.locationSettingsRoutes(graph: AppGraph, nav: NavHostController) {
    page<LocationSettingsRoute> { entry -> LocationSettingsPage(graph, nav, entry.toRoute<LocationSettingsRoute>().connectionId) }
}

@Composable
private fun LocationSettingsPage(graph: AppGraph, nav: NavHostController, id: String) {
    val session = remember(id) { graph.agentSessions.session(id) } ?: return
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    if (!features.userLocation) return
    val sharing = graph.locationSharing
    val shared by sharing.state.collectAsStateWithLifecycle()
    val source = remember(session) { ProfileLocation(session.client) }
    val profile by source.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var denied by rememberSaveable { mutableStateOf(false) }
    var notSaved by remember { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(source, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // Back from the system's settings, where it may have been taken away or given.
            sharing.check()
            if (sharing.allowed()) denied = false
            launch { session.events.filter { it.type == PersonEnvironment.UPDATED }.collect { source.refresh() } }
            source.refresh()
        }
    }
    // The one place the system's prompt comes from: the switch being turned on.
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        denied = !granted
        if (granted) sharing.turnOn(id)
    }
    LocationSettingsScreen(
        shared = id in shared.on,
        onShare = { on ->
            if (!on) sharing.turnOff(id) else if (!sharing.turnOn(id)) ask.launch(AndroidDeviceLocation.PERMISSION)
        },
        denied = denied,
        onOpenSettings = {
            context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        },
        profile = profile,
        onProfile = { shown -> scope.launch { if (!source.set(shown)) notSaved = true } },
        onRetry = { scope.launch { source.refresh() } },
        onBack = { nav.popBackStack() },
    )
    if (notSaved) HappyAlert(
        Alert(stringResource(R.string.common_error), stringResource(R.string.cloud_failed), listOf(AlertButton(stringResource(R.string.common_ok)))),
        onDismiss = { notSaved = false },
    )
}

/**
 * Settings › Location: "Share device location", this phone's own for this
 * server, with what it sends and who can read it under it, and, once the
 * system refused, that and the way to its settings; then "Show my location
 * on my profile", the person's on every device, with what teammates see.
 */
@Composable
internal fun LocationSettingsScreen(
    shared: Boolean,
    onShare: (Boolean) -> Unit,
    denied: Boolean,
    onOpenSettings: () -> Unit,
    profile: ProfileLocation.State,
    onProfile: (Boolean) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    AgentPage(stringResource(R.string.location_title), onBack) {
        SettingsCard(SettingsSection(
            listOfNotNull(
                SettingsEntry(
                    id = LocationSettingsTags.SHARE,
                    title = stringResource(R.string.location_share),
                    icon = { SettingsTile(Ionicon.LocationOutline, SettingsTiles.blue) },
                    toggle = shared,
                    onToggle = onShare,
                    toggleTag = LocationSettingsTags.SHARE_SWITCH,
                    chevron = false,
                ),
                if (denied && !shared) SettingsEntry(
                    id = LocationSettingsTags.DENIED,
                    title = stringResource(R.string.call_open_settings),
                    subtitle = stringResource(R.string.location_denied),
                    subtitleLines = 0,
                    onClick = onOpenSettings,
                ) else null,
            ),
            footer = stringResource(R.string.location_share_footer),
        ))
        val title = stringResource(R.string.location_profile)
        val icon: @Composable () -> Unit = { SettingsTile(Ionicon.PersonCircleOutline, SettingsTiles.gray) }
        SettingsCard(SettingsSection(
            listOf(when (profile) {
                ProfileLocation.State.Loading -> SettingsEntry(LocationSettingsTags.PROFILE, title, icon, loading = true, chevron = false)
                ProfileLocation.State.Failed -> SettingsEntry(LocationSettingsTags.PROFILE, title, icon, subtitle = stringResource(R.string.cloud_failed), onClick = onRetry, chevron = false)
                is ProfileLocation.State.Loaded -> SettingsEntry(
                    id = LocationSettingsTags.PROFILE,
                    title = title,
                    icon = icon,
                    toggle = profile.shown,
                    onToggle = onProfile,
                    toggleTag = LocationSettingsTags.PROFILE_SWITCH,
                    enabled = !profile.saving,
                    chevron = false,
                )
            }),
            footer = stringResource(R.string.location_profile_footer),
        ))
    }
}
