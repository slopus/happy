package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.launch

/** The badges the reader has seen in this open account. Never changes a conversation's read cursor. */
class HomeMessagesSeen {
    internal data class Badge(val unread: Int, val mentions: Int, val seq: Long) {
        private fun count(level: NotifyLevel) = when (level) {
            NotifyLevel.All -> unread
            NotifyLevel.Mentions -> mentions
            NotifyLevel.None -> 0
        }

        fun prompts(level: NotifyLevel, seen: Badge?): Boolean {
            val count = count(level)
            if (count == 0) return false
            if (seen == null || count > seen.count(level)) return true
            // The server caps counts. An ordinary message while mentions stay unchanged
            // must not bring back a mentions-only prompt.
            return count == seen.count(level) && seq > seen.seq && (level == NotifyLevel.All || count == ReadState.CAP)
        }
    }

    private val seen = mutableMapOf<String, Badge>()

    internal data class Pending(val index: Int, val badge: Badge)

    /** Rebuilt only with the feed. Insertion order is visual order, even for DMs that moved. */
    internal fun pending(items: List<AgentHomeItem>): MutableMap<String, Pending> {
        val pending = linkedMapOf<String, Pending>()
        val present = mutableSetOf<String>()
        items.forEachIndexed { index, item ->
            val row = (item as? AgentHomeItem.Row)?.row
            val level: NotifyLevel
            val badge: Badge
            when (row) {
                is AgentFeedRow.Channel -> {
                    level = row.notify
                    badge = Badge(row.unread, row.mentions, row.lastSeq)
                }
                is AgentFeedRow.DirectMessage -> {
                    level = row.notify
                    badge = Badge(row.unread, row.mentions, row.lastSeq)
                }
                else -> return@forEachIndexed
            }
            present += row.key
            val previous = seen[row.key]
            if (badge.prompts(level, previous)) pending[row.key] = Pending(index, badge)
            if (previous != null) {
                // A read can lower the counts before the next qualifying message.
                seen[row.key] = previous.copy(unread = minOf(previous.unread, badge.unread), mentions = minOf(previous.mentions, badge.mentions))
            }
        }
        seen.keys.retainAll(present)
        return pending
    }

    internal fun shown(key: String, badge: Badge) { seen[key] = badge }
}

/**
 * Centered just below Home's padded glass header. A 34 dp capsule inside a 48 dp
 * button overlays the list without moving it. Both grow with the reader's type size.
 */
@Composable
internal fun MessagesAbove(
    items: List<AgentHomeItem>,
    state: LazyListState,
    seen: HomeMessagesSeen,
    reduceMotion: Boolean,
    bottomInset: Dp,
    modifier: Modifier = Modifier,
) {
    val bottom = with(LocalDensity.current) { bottomInset.roundToPx() }
    val clearance = with(LocalDensity.current) { 56.dp.roundToPx() }
    var target by remember(state, seen) { mutableStateOf<Int?>(null) }
    LaunchedEffect(state, seen, items, bottom) {
        val pending = seen.pending(items)
        if (pending.isEmpty()) {
            target = null
            return@LaunchedEffect
        }
        snapshotFlow { state.layoutInfo }.collect { info ->
            // Offsets start below the top content padding. The lazy list can still
            // report rows hidden behind the glass. Search and a banner precede items.
            val headers = info.totalItemsCount - items.size - 1
            if (headers < 0) return@collect
            val first = info.visibleItemsInfo.firstOrNull { it.offset + it.size > 0 } ?: return@collect
            for (visible in info.visibleItemsInfo) {
                if (visible.offset + visible.size <= 0 || visible.offset >= info.viewportEndOffset - bottom) continue
                val key = visible.key as? String ?: continue
                pending.remove(key)?.let { seen.shown(key, it.badge) }
            }
            target = pending.values.firstOrNull()?.index?.plus(headers)?.takeIf { it < first.index }
        }
    }
    val scope = rememberCoroutineScope()
    val index = target ?: return
    Box(modifier.testTag("home.messagesAbove").heightIn(min = 48.dp).clip(CircleShape)
        .semantics { liveRegion = LiveRegionMode.Polite }
        .clickable(role = Role.Button) {
            scope.launch {
                if (reduceMotion) state.scrollToItem(index, -clearance) else state.animateScrollToItem(index, -clearance)
            }
        }, contentAlignment = Alignment.Center) {
        Row(
            Modifier.testTag("home.messagesAbove.pill").background(Color(0xFF006EE6), CircleShape)
                .heightIn(min = 34.dp).padding(horizontal = 14.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ionicon.ArrowUp, 16.dp, Color.White)
            Text(stringResource(R.string.messaging_messages_above), color = Color.White,
                style = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.SemiBold))
        }
    }
}
