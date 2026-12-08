package com.slopus.happy.ui.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.ui.components.AnnouncementCard
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.onSeen
import com.slopus.happy.ui.connection.AgentHomeSpec
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.start.LiquidMetalMark
import com.slopus.happy.ui.theme.HappyTheme

internal data class HomeAnnouncement(
    val key: String,
    val title: String,
    val body: String,
    val open: () -> Unit,
    val dismiss: () -> Unit,
    val mark: (@Composable () -> Unit)? = null,
    val shown: (() -> Unit)? = null,
)

internal val LocalHomeAnnouncements = compositionLocalOf { emptyList<HomeAnnouncement>() }

@Composable
internal fun waitlistAnnouncement(
    id: String,
    handle: String,
    open: () -> Unit,
    dismiss: () -> Unit,
    // The row is keyed locally by connection, but the notice sends only install attribution.
    record: (AnalyticsEvent) -> Unit = { Analytics.record(it, AnalyticsAccount.HappyCloud(null, null, null)) },
) = HomeAnnouncement(
    id, stringResource(R.string.cloud_waitlist_admitted_title, handle), stringResource(R.string.cloud_waitlist_admitted_body),
    open = { record(AnalyticsEvent.CloudWaitlistNoticeOpened); open() },
    dismiss = { record(AnalyticsEvent.CloudWaitlistNoticeDismissed); dismiss() },
    mark = { LiquidMetalMark(Modifier.size(AgentHomeSpec.mark * 2), fallbackColor = HappyTheme.colors.textSecondary) },
    shown = { record(AnalyticsEvent.CloudWaitlistNoticeShown) },
)

/** Notices stay at the top of home, including above the empty and loading states. */
@Composable
internal fun HomeAnnouncementArea(top: Dp, enabled: Boolean = true, content: @Composable (Dp) -> Unit) {
    if (!enabled || LocalHomeAnnouncements.current.isEmpty()) {
        content(top)
        return
    }
    Column(Modifier.fillMaxSize().padding(top = top)) {
        HomeAnnouncements(Modifier.heightIn(max = 180.dp))
        Box(Modifier.weight(1f)) { content(GlassSpec.feather) }
    }
}

@Composable
private fun HomeAnnouncements(modifier: Modifier = Modifier) {
    val notices = LocalHomeAnnouncements.current
    if (notices.isEmpty()) return
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.contentMaxWidth(LocalWindowLayout.current).verticalScroll(rememberScrollState())
                .padding(horizontal = HomeCardSpec.inset, vertical = HomeCardSpec.contentTop),
            verticalArrangement = Arrangement.spacedBy(HomeCardSpec.contentTop),
        ) {
            notices.forEach { notice ->
                key(notice.key) {
                    val card = Modifier.testTag("home.announcement.${notice.key}")
                    val shown = notice.shown
                    val modifier = if (shown == null) card else {
                        // The card can scroll or the window can pause without starting another Home visit.
                        // Returning to Home after leaving it mounts a fresh card for this server.
                        val impression = remember { Impression() }
                        card.onSeen(notice.key) { impression.record(shown) }
                    }
                    AnnouncementCard(
                        notice.title, notice.body, notice.open, notice.dismiss,
                        modifier, mark = notice.mark,
                    )
                }
            }
        }
    }
}

private class Impression {
    private var recorded = false
    fun record(shown: () -> Unit) {
        if (recorded) return
        recorded = true
        shown()
    }
}
