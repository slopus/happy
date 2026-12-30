package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.currentBackStackEntryAsState
import com.slopus.happy.R
import com.slopus.happy.payments.StoreLink
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.components.PickerSheetOption
import com.slopus.happy.ui.components.PickerSheetSpec
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.theme.HappyTheme

object StoreLinkTags {
    const val SHEET = "storeLink.sheet"
    const val TITLE = "storeLink.title"
    const val FAILED = "storeLink.failed"
    const val SAVE = "storeLink.save"
}

/**
 * Opens the picker by itself for a purchase just linked, once nothing else
 * is on screen: on home or Support Happy's page, settled and in front, with
 * no menu, sheet or dialog up. [quiet] says the rest (no call, offer or
 * onboarding). Until then the question waits; it never comes up over a chat.
 */
@Composable
fun StoreLinkQuestion(asks: Boolean, nav: NavHostController, quiet: Boolean, onAsk: () -> Unit) {
    if (!asks) return
    val entry = nav.currentBackStackEntryAsState().value ?: return
    val resumed = entry.lifecycle.currentStateAsState().value == Lifecycle.State.RESUMED
    val place = entry.destination.hasRoute<HomeRoute>() || entry.destination.hasRoute<SupportRoute>()
    val clear = LocalOverlays.current?.isEmpty != false
    val now = quiet && resumed && place && clear
    LaunchedEffect(now) { if (now) onAsk() }
}

/**
 * The app's one picker of the server that gets the subscription's credits
 * ([StoreLink.choosing]), over whatever page is up: opened by
 * [StoreLinkQuestion], and from Support Happy's page. Closed by back or a
 * swipe, it changes nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoreLinkHost(link: StoreLink) {
    val shown = link.choosing.collectAsStateWithLifecycle().value ?: return
    TrackOverlay(true, link::dismissChoice)
    ModalBottomSheet(
        onDismissRequest = link::dismissChoice,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(StoreLinkTags.SHEET),
    ) {
        SheetStatusIcons()
        StoreLinkPanel(shown, link::choose)
    }
}

/**
 * The sheet's content, 24 in: the question (17 semibold, wrapping), what
 * the choice does under it (13 secondary, 4 below), then the account's
 * servers 8 under it as [PickerSheetOption]s, at least 56 each, the one that
 * has the credits chosen. A tap only selects; Save, 16 under them and always
 * in reach, sends it, and is greyed out until there is something to save.
 * While it saves the servers are faded and can't be tapped; what stood in
 * the way is said over Save.
 */
@Composable
fun StoreLinkPanel(choosing: StoreLink.Choosing, onSave: (String) -> Unit) {
    val colors = HappyTheme.colors
    val inset = Modifier.padding(horizontal = PickerSheetSpec.rowInset)
    val current = choosing.subscription.serverId.takeUnless { choosing.subscription.needsServer }
    var selected by rememberSaveable(choosing.subscription.id) { mutableStateOf(current) }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 16.dp)) {
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
            Text(stringResource(R.string.store_link_title), style = PickerSheetSpec.title, color = colors.text, modifier = inset.testTag(StoreLinkTags.TITLE).semantics { heading() })
            Text(
                // A choice made before is only for the payments still to come; the first also gets those that waited.
                stringResource(if (choosing.subscription.needsServer) R.string.store_link_message else R.string.store_link_message_change),
                style = PickerSheetSpec.description,
                color = colors.textSecondary,
                modifier = inset.padding(top = 4.dp),
            )
            Column(Modifier.padding(top = 8.dp).selectableGroup()) {
                for (server in choosing.servers) {
                    PickerSheetOption(
                        key = server.id,
                        label = server.name,
                        description = null,
                        selected = server.id == selected,
                        onClick = { selected = server.id },
                        disabled = choosing.saving,
                    )
                }
            }
        }
        if (choosing.failed) {
            Text(
                networkProblem(R.string.store_link_failed),
                style = PickerSheetSpec.description,
                color = colors.warningCritical,
                modifier = inset.padding(top = 8.dp).testTag(StoreLinkTags.FAILED).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        RoundButton(
            stringResource(R.string.common_save),
            onClick = { selected?.let(onSave) },
            enabled = selected != null && selected != current,
            loading = choosing.saving,
            modifier = inset.padding(top = 16.dp).fillMaxWidth().testTag(StoreLinkTags.SAVE),
        )
    }
}
