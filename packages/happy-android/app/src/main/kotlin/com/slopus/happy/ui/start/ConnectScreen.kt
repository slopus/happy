package com.slopus.happy.ui.start

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.Control
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.TopBar

/**
 * First launch and Add share Install Desktop's [HeroStep] with its still TV,
 * centred slide text and one filled pill on the primary line. Only Add has
 * Close. Set up a server and Get help live in the top right ⋮.
 */
@Composable
internal fun ConnectScreen(
    scanning: Boolean,
    onScan: () -> Unit,
    onSetUpServer: () -> Unit,
    onClose: (() -> Unit)? = null,
) {
    Box(Modifier.fillMaxSize()) {
        HeroStep(
            modifier = Modifier.testTag(StartTags.BACKGROUND),
            words = {
                HeroTitle(stringResource(R.string.onboarding_connect_title))
                Text(
                    text = stringResource(R.string.onboarding_connect_body),
                    style = StartGallerySpec.body.copy(lineBreak = LineBreak.Paragraph),
                    color = heroText(secondary = true),
                    textAlign = TextAlign.Center,
                )
            },
            actions = {
                HeroActionsTop()
                RoundButton(
                    title = stringResource(R.string.onboarding_scan_button),
                    onClick = onScan,
                    loading = scanning,
                    modifier = Modifier.testTag(StartTags.SCAN),
                )
            },
        )
        TopBar(
            modifier = Modifier.windowInsetsPadding(WindowInsets.displayCutout),
            navigationIcon = {
                if (onClose != null) {
                    StartControl(Ionicon.Close, stringResource(R.string.start_close), heroText(), {
                        Analytics.control(Control.Close)
                        onClose()
                    }, Modifier.testTag(StartTags.CLOSE))
                }
            },
            title = {},
        ) {
            StartMore(
                tint = heroText(),
                modifier = Modifier.testTag(StartTags.MORE),
                enabled = !scanning,
                onSetUpServer = onSetUpServer,
            )
        }
    }
}
