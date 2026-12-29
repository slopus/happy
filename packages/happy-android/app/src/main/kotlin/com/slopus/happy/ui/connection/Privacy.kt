package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.ui.clienttools.ClientToolSettingsTags
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.ProvideRowReveal
import com.slopus.happy.ui.browser.rememberLinkMenu
import com.slopus.happy.ui.page
import com.slopus.happy.ui.settings.SettingsCard
import com.slopus.happy.ui.settings.SettingsEntry
import com.slopus.happy.ui.settings.SettingsSection
import com.slopus.happy.ui.settings.SettingsSpec
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** Privacy, under both kinds of account's Settings (iOS's Privacy page); [reveal] as on settings. */
@Serializable data class PrivacyRoute(val reveal: String? = null)

object PrivacyTags {
    const val ROW = "settings.privacy"
    const val ANALYTICS = "privacy.analytics"
    const val ANALYTICS_SWITCH = "privacy.analytics.switch"
    const val POLICY = "privacy.policy"
}

internal fun NavGraphBuilder.privacyRoutes(graph: AppGraph, nav: NavHostController) {
    page<PrivacyRoute> { entry -> ProvideRowReveal(entry.toRoute<PrivacyRoute>().reveal) { PrivacyPage(graph, nav) } }
}

/** Settings' Privacy row, a card of its own; with it, on an agent connection, its Location and what its agents may do in this app. */
@Composable
fun privacySection(onPrivacy: () -> Unit, onClientTools: (() -> Unit)? = null, onLocation: (() -> Unit)? = null) = SettingsSection(
    listOfNotNull(
        SettingsEntry(
            id = PrivacyTags.ROW,
            target = com.slopus.happy.analytics.Screen.SettingsPrivacy,
            title = stringResource(R.string.settings_account_privacy),
            icon = { SettingsTile(Ionicon.LockClosedOutline, SettingsTiles.blue) },
            onClick = onPrivacy,
        ),
        onLocation?.let { open ->
            SettingsEntry(
                id = LocationSettingsTags.ROW,
                title = stringResource(R.string.location_title),
                icon = { SettingsTile(Ionicon.LocationOutline, SettingsTiles.blue) },
                onClick = open,
            )
        },
        onClientTools?.let { open ->
            SettingsEntry(
                id = ClientToolSettingsTags.ROW,
                title = stringResource(R.string.client_tools_title),
                icon = { SettingsTile(Ionicon.PhonePortraitOutline, SettingsTiles.indigo) },
                onClick = open,
            )
        },
    ),
)

@Composable
private fun PrivacyPage(graph: AppGraph, nav: NavHostController) {
    val analytics by graph.analyticsSwitch.on.collectAsStateWithLifecycle()
    /** What Settings says when the switch couldn't be set: a string, or nothing. */
    var analyticsNotSaved by remember { mutableStateOf<Int?>(null) }
    val scope = rememberCoroutineScope()
    PrivacyScreen(
        analytics = analytics,
        // Off takes effect at once even when it can't be written down; then the next start would turn it on again, which Settings says.
        // On is refused while the last install id can't be deleted, or when it can't be written down: it stays off, and Settings says so.
        onAnalytics = { on ->
            scope.launch {
                val saved = graph.analyticsSwitch.set(on)
                if (!saved) analyticsNotSaved = if (on) R.string.settings_analytics_not_turned_on else R.string.settings_analytics_not_saved
                // Only once it is on can it say so; turning it off sends nothing.
                else if (on) com.slopus.happy.analytics.Analytics.config(com.slopus.happy.analytics.ConfigAction.AnalyticsEnable).ok()
            }
        },
        onBack = { nav.popBackStack() },
    )
    analyticsNotSaved?.let { message ->
        HappyAlert(
            Alert(
                title = stringResource(R.string.common_error),
                message = stringResource(message),
                buttons = listOf(AlertButton(stringResource(R.string.common_ok))),
            ),
            onDismiss = { analyticsNotSaved = null },
        )
    }
}

/**
 * Privacy: this phone's Analytics switch. Off, nothing is shared from this
 * phone whatever its accounts say, and what waited to be sent is deleted.
 * Under it, that it is this phone's, what is sent, in PRIVACY.md's words
 * (what, the IDs, what never is), and the privacy policy.
 */
@Composable
fun PrivacyScreen(analytics: Boolean, onAnalytics: (Boolean) -> Unit, onBack: () -> Unit) {
    val uriHandler = LocalUriHandler.current
    AgentPage(stringResource(R.string.settings_account_privacy), onBack) {
        SettingsCard(SettingsSection(
            listOf(SettingsEntry(
                id = PrivacyTags.ANALYTICS,
                control = com.slopus.happy.analytics.Control.SettingAnalytics,
                title = stringResource(R.string.settings_account_analytics),
                icon = { SettingsTile(Ionicon.AnalyticsOutline, SettingsTiles.blue) },
                toggle = analytics,
                onToggle = onAnalytics,
                toggleTag = PrivacyTags.ANALYTICS_SWITCH,
                chevron = false,
            )),
            footer = listOf(
                stringResource(R.string.settings_privacy_analytics_device),
                stringResource(R.string.settings_privacy_analytics_what),
                stringResource(R.string.settings_privacy_analytics_ids),
                stringResource(R.string.settings_privacy_analytics_never),
            ).joinToString("\n\n"),
        ))
        SettingsCard(SettingsSection(
            listOf(SettingsEntry(
                id = PrivacyTags.POLICY,
                control = com.slopus.happy.analytics.Control.AboutPrivacy,
                title = stringResource(R.string.settings_privacy_policy),
                icon = { SettingsTile(Ionicon.ShieldCheckmarkOutline, SettingsTiles.blue) },
                onClick = { uriHandler.openUri(SettingsSpec.PRIVACY_URL) },
                onLongClick = rememberLinkMenu(SettingsSpec.PRIVACY_URL),
            )),
        ))
    }
}
