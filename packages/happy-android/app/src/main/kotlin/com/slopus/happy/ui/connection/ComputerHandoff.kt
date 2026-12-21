package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.window.DialogProperties
import com.slopus.happy.R
import com.slopus.happy.ui.components.PageDialog
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.InstallSteps
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.start.emphasized
import com.slopus.happy.ui.theme.HappyTheme

/**
 * The onboarding chat's computer step, handed off to the computer (Steve, 2026-12-21): Continue on desktop on the
 * step's card opens this over the chat. It says what to do there, the three numbered steps the walk's computer step
 * has, with Scan QR code as desktop's rainbow pill. Once the phone approved the computer it says setup goes on there,
 * and it stays until the chat says onboarding is finished; the chat then completes, as its Complete does. Skip goes
 * back to the chat and answers the card as skipped; Back only closes it. The mirror of Happy Desktop's Continue on
 * the phone. The agent's own words for it (the card's `screen_title`, `screen_body` and `skip_label`) stand over the
 * app's, where it wrote them.
 */
@Composable
internal fun ComputerHandoffPage(
    card: SetupStepCard,
    onScan: () -> Unit,
    onSkip: () -> Unit,
    onClose: () -> Unit,
) {
    val title = card.custom?.screenTitle
    val body = card.custom?.screenBody
    // From the computer's approval on, setup goes on there.
    val continuing = card.phase == SetupStepCard.Phase.Waiting || card.phase is SetupStepCard.Phase.Done
    PageDialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler(onBack = onClose)
        val dark = HappyTheme.colors.dark
        val uriHandler = LocalUriHandler.current
        val scanTitle = stringResource(R.string.onboarding_scan_button)
        Box(Modifier.fillMaxSize().testTag(HANDOFF_TAG)) {
            GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
            CloudFrame(
                pinActions = true,
                raised = true,
                title = if (continuing) stringResource(R.string.cloud_chat_handoff_waiting_title) else title ?: stringResource(R.string.cloud_chat_handoff_title),
                onBack = onClose,
                body = if (continuing) stringResource(R.string.cloud_chat_handoff_waiting_body) else body,
                art = R.raw.state_tv,
                primary = if (continuing) null else CloudAction(scanTitle, onScan, loading = card.phase == SetupStepCard.Phase.Working, rainbow = true),
                secondary = CloudAction(card.custom?.skipLabel ?: stringResource(R.string.cloud_chat_step_skip), onSkip),
                keepsPrimaryRoom = true,
                scrollsHeader = true,
            ) {
                if (!continuing) {
                    val text = if (dark) StartSpec.darkText else StartSpec.lightText
                    val cloud = stringResource(R.string.computer_step_cloud)
                    val desktopButton = stringResource(R.string.computer_step_desktop_button)
                    InstallSteps(
                        text,
                        text.copy(alpha = StartSpec.SECONDARY_ALPHA),
                        onOpenSite = { chatControl(com.slopus.happy.analytics.Control.ChatOpenLink, card); uriHandler.openUri(com.slopus.happy.ui.onboarding.DESKTOP_URL) },
                        download = R.string.computer_step_download,
                        second = emphasized(stringResource(R.string.computer_step_switch, cloud, desktopButton), text, cloud, desktopButton),
                        third = emphasized(stringResource(R.string.computer_step_scan, scanTitle), text, scanTitle),
                    )
                }
            }
        }
    }
}

internal const val HANDOFF_TAG = "onboarding-chat-computer-handoff"

/** The computer step's card whose handoff page is open over the chat, by its agent item; null: none. */
internal val LocalComputerHandoff = androidx.compose.runtime.staticCompositionLocalOf<androidx.compose.runtime.MutableState<String?>?> { null }
