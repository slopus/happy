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
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.payments.Offers
import com.slopus.happy.payments.StoreLink
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.PickerSheetOption
import com.slopus.happy.ui.components.PickerSheetSpec
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.theme.HappyTheme

object StoreLinkTags {
    const val SHEET = "storeLink.sheet"
    const val TITLE = "storeLink.title"
    const val FAILED = "storeLink.failed"
}

/**
 * The app's one picker of the server that gets the subscription's credits
 * ([StoreLink.choosing]), over whatever page is up: by itself once, after
 * linking with several servers, and from Support Happy's page. It waits
 * while an offer sheet is up. Closed by back or a swipe, it changes nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoreLinkHost(link: StoreLink, offers: Offers) {
    val choosing by link.choosing.collectAsStateWithLifecycle()
    val offer by offers.sheet.collectAsStateWithLifecycle()
    val shown = choosing?.takeIf { offer == null } ?: return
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
 * has the credits chosen. While one is saved, all are faded and can't be
 * tapped; what stood in the way is said over the list.
 */
@Composable
fun StoreLinkPanel(choosing: StoreLink.Choosing, onChoose: (String) -> Unit) {
    val colors = HappyTheme.colors
    val inset = Modifier.padding(horizontal = PickerSheetSpec.rowInset)
    val chosen = choosing.saving ?: choosing.subscription.serverId.takeUnless { choosing.subscription.needsServer }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)) {
        Text(stringResource(R.string.store_link_title), style = PickerSheetSpec.title, color = colors.text, modifier = inset.testTag(StoreLinkTags.TITLE).semantics { heading() })
        Text(
            // A choice made before is only for the payments still to come; the first also gets those that waited.
            if (choosing.subscription.needsServer) stringResource(R.string.store_link_message, choosing.subscription.credits.short()) else stringResource(R.string.store_link_message_change),
            style = PickerSheetSpec.description,
            color = colors.textSecondary,
            modifier = inset.padding(top = 4.dp),
        )
        if (choosing.failed) {
            Text(
                networkProblem(R.string.store_link_failed),
                style = PickerSheetSpec.description,
                color = colors.warningCritical,
                modifier = inset.padding(top = 8.dp).testTag(StoreLinkTags.FAILED).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        Column(Modifier.padding(top = 8.dp).selectableGroup()) {
            for (server in choosing.servers) {
                PickerSheetOption(
                    key = server.id,
                    label = server.name,
                    description = null,
                    selected = server.id == chosen,
                    onClick = { onChoose(server.id) },
                    disabled = choosing.saving != null,
                )
            }
        }
    }
}
