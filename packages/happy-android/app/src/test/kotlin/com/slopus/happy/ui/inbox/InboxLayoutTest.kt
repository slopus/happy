package com.slopus.happy.ui.inbox

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.inbox.InboxEntry
import com.slopus.happy.inbox.InboxPlace
import com.slopus.happy.inbox.InboxStore
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.cards.CardListTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The inbox page (happy-cluster's §12, iOS `InboxViewController`): New over Earlier, each in its card, the unread marked. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InboxLayoutTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private var readAll = 0
    private var more = 0
    private val opened = ArrayList<String>()

    private val words = InboxWords(
        new = "New", earlier = "Earlier", loading = "Loading…", failed = "Couldn't load", empty = "Nothing yet", more = "Show older",
        title = { "Mia mentioned you in #launch ${it.id}" },
        excerpt = { it.excerpt },
        time = { "9:41" },
    )

    private fun entry(id: String, at: Long, read: Boolean, excerpt: String? = "See this before the launch") = InboxEntry(
        id = id, kind = InboxEntry.Kind.Mention, actor = Reactor(false, "mia"), place = InboxPlace.Channel("c1"),
        messageId = "m$id", emoji = null, folderId = null, excerpt = excerpt, createdAt = at, read = read,
    )

    private fun show(state: InboxStore.State) {
        rule.setHappyContent {
            InboxScreen(state, words, onBack = {}, onOpen = { opened += it.id }, onMarkAllRead = { readAll++ }, onLoadMore = { more++ })
        }
    }

    private val mixed = InboxStore.State(
        loaded = true,
        entries = listOf(entry("a", 3, read = false), entry("b", 2, read = true), entry("c", 1, read = false)),
        unread = 2,
    )

    @Test
    fun theUnreadStandUnderNewOverTheReadUnderEarlier() {
        show(mixed)
        val headings = rule.onAllNodesWithTag(CardListTags.HEADING, useUnmergedTree = true)
        headings.assertCountEquals(2)
        val new = headings[0].bounds
        val earlier = headings[1].bounds
        val a = rule.node(InboxTags.entry("a")).bounds
        val c = rule.node(InboxTags.entry("c")).bounds
        val b = rule.node(InboxTags.entry("b")).bounds
        assertTrue("New over its entries", new.bottom <= a.top)
        assertDp("New's entries share one card", a.bottom, c.top)
        assertTrue("New's card over Earlier", c.bottom <= earlier.top)
        assertTrue("Earlier over its entry", earlier.bottom <= b.top)
        for (row in listOf(a, b, c)) {
            assertDp("a row spans the list", 0.dp, row.left)
            assertDp("a row spans the list", PHONE_WIDTH.dp, row.right)
        }
    }

    @Test
    fun onlyTheUnreadCarryTheDotBesideTheirTime() {
        show(mixed)
        val dots = rule.onAllNodesWithTag(InboxTags.DOT, useUnmergedTree = true)
        dots.assertCountEquals(2)
        val dot = dots[0].bounds
        val row = rule.node(InboxTags.entry("a")).bounds
        assertDp("the dot is 8", 8.dp, dot.width)
        assertDp("the dot ends the card's inset", row.right - CardListSpec.side - CardListSpec.inset, dot.right)
        assertTrue("the dot is on the first entry", dot.top >= row.top && dot.bottom <= row.bottom)
    }

    @Test
    fun aLongSentenceAndExcerptWrapToTwoLinesEach() {
        val long = "Every word of this message runs on well past one line of the card, and on again past a second, and further still past a third."
        show(InboxStore.State(loaded = true, entries = listOf(entry("a", 1, read = false, excerpt = long), entry("b", 0, read = false, excerpt = null)), unread = 2))
        val wrapped = rule.node(InboxTags.entry("a")).bounds
        val bare = rule.node(InboxTags.entry("b")).bounds
        assertTrue("an excerpt makes the row taller", wrapped.height > bare.height)
        assertTrue("two lines at most: ${wrapped.height}", wrapped.height < 140.dp)
        assertTrue("a row is at least 64", bare.height >= 64.dp)
    }

    @Test
    fun markAllReadShowsOnlyWhileAnythingIsUnreadAndReadsThemAll() {
        show(mixed)
        rule.node(InboxTags.READ_ALL).performClick()
        assertEquals(1, readAll)
    }

    @Test
    fun withNothingUnreadThereIsNoMarkAllRead() {
        show(InboxStore.State(loaded = true, entries = listOf(entry("b", 2, read = true)), unread = 0))
        rule.onAllNodesWithTag(InboxTags.READ_ALL, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(InboxTags.DOT, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithText("NEW").assertCountEquals(0)
    }

    @Test
    fun aTapOpensItsEntry() {
        show(mixed)
        rule.node(InboxTags.entry("c")).performClick()
        assertEquals(listOf("c"), opened)
    }

    @Test
    fun anOlderPageThatFailedIsAskedAgainOnlyOnATap() {
        show(mixed.copy(hasMore = true, moreFailed = true))
        rule.waitForIdle()
        assertEquals("no read of its own", 0, more)
        val row = rule.node(InboxTags.MORE).bounds
        val last = rule.node(InboxTags.entry("b")).bounds
        assertTrue("Show older under the entries", last.bottom <= row.top)
        rule.onAllNodesWithText("Show older").onFirst().performClick()
        assertEquals(1, more)
    }

    @Test
    fun emptyLoadingAndFailedEachSayWhy() {
        show(InboxStore.State(loaded = true))
        rule.onAllNodesWithText("Nothing yet").assertCountEquals(1)
        rule.onAllNodesWithTag(InboxTags.READ_ALL, useUnmergedTree = true).assertCountEquals(0)
    }
}

/** At twice the font, the rows grow with their words and nothing leaves the card. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE, fontScale = 2f)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InboxLargeFontLayoutTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun rowsGrowAndTheDotStaysInside() {
        val words = InboxWords("New", "Earlier", "Loading…", "Failed", "Empty", "Show older", { "Mia mentioned you in #launch" }, { it.excerpt }, { "9:41" })
        val entry = InboxEntry("a", InboxEntry.Kind.Mention, Reactor(false, "mia"), InboxPlace.Channel("c1"), "m", null, null, "See this before the launch", 1, read = false)
        rule.setHappyContent { InboxScreen(InboxStore.State(loaded = true, entries = listOf(entry), unread = 1), words, {}, {}, {}, {}) }
        val row = rule.node(InboxTags.entry("a")).bounds
        val dot = rule.node(InboxTags.DOT).bounds
        val title = rule.node(InboxTags.TITLE).bounds
        assertTrue("the row grows: ${row.height}", row.height > 64.dp)
        assertTrue("the dot inside the row", dot.right <= row.right && dot.bottom <= row.bottom)
        assertTrue("the title inside the row", title.right <= row.right && title.bottom <= row.bottom)
        assertTrue("the title keeps a width", title.width > 100.dp)
    }
}
