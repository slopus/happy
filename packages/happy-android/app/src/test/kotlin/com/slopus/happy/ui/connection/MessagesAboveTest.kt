package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.tablet.LocalSidebarHome
import com.slopus.happy.ui.tablet.SidebarHome
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MessagesAboveTest {
    @get:Rule val rule = createComposeRule()
    private val channel = AgentFeedRow.Channel("c", "general", unread = 1, mentions = 1, lastSeq = 1)
    private val dm = AgentFeedRow.DirectMessage("d", emptyList(), unread = 1, lastSeq = 1)
    private val first = mutableStateOf(channel)
    private val account = mutableStateOf("acme")
    private val pill get() = rule.node("home.messagesAbove")
    private val list get() = rule.node(AgentHomeTags.LIST)
    private fun show(sidebar: Boolean = false, start: Int = 22) {
        val state = LazyListState(start)
        val names = listOf("design", "engineering", "launch", "marketing", "mobile", "music", "operations", "product", "random", "releases", "research", "support", "team", "weekend", "writing")
        val actions = MessagingRowActions({ error("opened") }, {}, {}, {}, { error("read") }, {}, {}, { _, _ -> })
        rule.setHappyContent {
            val rows = buildList {
                add(AgentFeedRow.Section(AgentFeedSection.Channels))
                add(first.value)
                repeat(44) { add(AgentFeedRow.Channel("room$it", names[it % names.size])) }
                add(AgentFeedRow.Section(AgentFeedSection.DirectMessages))
                add(dm)
            }
            CompositionLocalProvider(LocalSidebarHome provides if (sidebar) SidebarHome() else null) {
                AgentHomeScreen("Acme", AgentFeed(loaded = true, rows = rows), AgentLinkStatus.Connected,
                    AccountMenu(listOf(AccountMenuEntry(account.value, "Acme", agent = true, active = true))),
                    AgentHomeActions({}, {}, {}, {}, {}, {}, messaging = actions), listState = state)
            }
        }
    }

    @Test fun restoredAboveScrollsToTheRowAndOnlyNewActivityBringsItBack() {
        show()
        pill.assertHasClickAction()
        assertDp("hit area", 48.dp, pill.bounds.height)
        val capsule = rule.node("home.messagesAbove.pill").bounds
        assertDp("capsule", 34.dp, capsule.height)
        assertDp("center", (list.bounds.left + list.bounds.right) / 2, (capsule.left + capsule.right) / 2)
        assertTrue(capsule.top > rule.node(AgentHomeTags.BAR).bounds.bottom)
        System.getenv("HAPPY_SHOTS_DIR")?.let { dir ->
            val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
            File(File(dir).apply { mkdirs() }, "home-messages-above.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        pill.performClick()
        pill.assertDoesNotExist()
        rule.node(AgentHomeTags.row(channel.key)).assertExists()
        list.performScrollToIndex(22)
        pill.assertDoesNotExist()
        first.value = channel.copy(unread = 2, lastSeq = 2)
        pill.assertDoesNotExist()
        first.value = channel.copy(unread = 3, mentions = 2, lastSeq = 3)
        pill.assertExists()
        first.value = channel.copy(notify = NotifyLevel.None)
        pill.assertDoesNotExist()
    }

    @Test fun sidebarAccountsForSearchAndRemembersSeenRowsUntilAccountSwitch() {
        show(sidebar = true, start = 0)
        pill.assertDoesNotExist()
        list.performScrollToIndex(22)
        pill.assertDoesNotExist()
        account.value = "other"
        pill.performClick()
        rule.node(AgentHomeTags.row(channel.key)).assertExists()
        pill.assertDoesNotExist()
    }

    @Test fun onlyQualifyingHumanBadgesPromptInDisplayOrder() {
        val seen = HomeMessagesSeen()
        fun pending(vararg rows: AgentFeedRow) = seen.pending(agentHomeItems(AgentFeed(true, rows.toList())))
        val candidates = pending(AgentFeedRow.Feed(5), channel.copy(channelId = "quiet", notify = NotifyLevel.None),
            channel.copy(channelId = "dot", unread = 0, mentions = 0, marked = true, notify = NotifyLevel.All),
            channel.copy(channelId = "ordinary", mentions = 0), dm, channel)
        assertEquals(listOf(dm.key, channel.key), candidates.keys.toList())
        seen.shown(dm.key, candidates.getValue(dm.key).badge)
        assertEquals(listOf(channel.key), pending(channel, dm).keys.toList())
        assertFalse(dm.key in pending(dm.copy(lastSeq = 2)))
        assertTrue(dm.key in pending(dm.copy(unread = 2, lastSeq = 3)))
    }

    @Test fun sequenceAloneOnlyPromptsAtTheCountCap() {
        for (level in listOf(NotifyLevel.All, NotifyLevel.Mentions)) {
            val seen = HomeMessagesSeen.Badge(1, 1, 10)
            assertFalse(seen.copy(seq = 11).prompts(level, seen))
            val capped = HomeMessagesSeen.Badge(ReadState.CAP, ReadState.CAP, 100)
            assertFalse(capped.prompts(level, capped))
            assertTrue(capped.copy(seq = 101).prompts(level, capped))
        }
    }
}
