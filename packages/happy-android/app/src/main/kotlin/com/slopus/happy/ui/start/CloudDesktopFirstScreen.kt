package com.slopus.happy.ui.start

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.slopus.happy.R

object CloudDesktopFirstTags {
    const val PREFIX = "cloudDesktopFirst"
    const val BACKGROUND = "cloudDesktopFirst.background"
    const val ART = "cloudDesktopFirst.art"
    const val TITLE = "cloudDesktopFirst.title"
    const val DESCRIPTION = "cloudDesktopFirst.description"
    const val SITE = "cloudDesktopFirst.site"
    const val CONTINUE = "cloudDesktopFirst.continue"
}

/**
 * mobile-cloud-desktop-first's test variant, after the first screen's
 * Start on Happy Cloud and before its sign-in: agents need a Claude or
 * Codex sign-in, which is easiest on a computer, so start Happy Cloud in
 * Happy Desktop and come back. In Pair my computer's frame ([StartStep]),
 * so it reads as that screen does:
 *
 *   TV scene           the slides' square, as Pair my computer's
 *   title              "Start Happy Cloud on your computer"
 *   description        why (the sign-in), then the steps: Happy Desktop,
 *                      Happy Cloud there, the same account here
 *   the site           "Download from happy.engineering"
 *   Continue on this   where Start is: Happy Cloud's sign-in, as Start's
 *   phone              control does
 *
 * The standard bar, clear over the gradient, with back alone: Happy
 * Cloud's ways have no ⋮.
 */
@Composable
fun CloudDesktopFirstScreen(
    onBack: () -> Unit,
    onContinue: () -> Unit,
    onOpenSite: () -> Unit,
    modifier: Modifier = Modifier,
) {
    StartStep(
        tags = CloudDesktopFirstTags.PREFIX,
        title = stringResource(R.string.start_cloud_desktop_title),
        description = stringResource(R.string.start_cloud_desktop_why) + "\n" + stringResource(R.string.start_cloud_desktop_steps),
        onOpenSite = onOpenSite,
        action = stringResource(R.string.start_cloud_desktop_continue),
        actionTag = CloudDesktopFirstTags.CONTINUE,
        onAction = onContinue,
        acting = false,
        onBack = onBack,
        modifier = modifier,
    )
}
