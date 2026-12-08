package com.slopus.happy.ui.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.AnnouncementCard
import com.slopus.happy.ui.components.GlassSpec

internal data class HomeAnnouncement(val key: String, val title: String, val body: String, val open: () -> Unit, val dismiss: () -> Unit)

internal val LocalHomeAnnouncements = compositionLocalOf { emptyList<HomeAnnouncement>() }

@Composable
internal fun waitlistAnnouncement(id: String, handle: String, open: () -> Unit, dismiss: () -> Unit) = HomeAnnouncement(
    id, stringResource(R.string.cloud_waitlist_admitted_title), stringResource(R.string.cloud_waitlist_admitted_body, handle), open, dismiss,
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
internal fun HomeAnnouncements(modifier: Modifier = Modifier) {
    val notices = LocalHomeAnnouncements.current
    if (notices.isEmpty()) return
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        notices.forEach { notice ->
            key(notice.key) {
                AnnouncementCard(notice.title, notice.body, notice.open, notice.dismiss, Modifier.testTag("home.announcement.${notice.key}"))
            }
        }
    }
}
