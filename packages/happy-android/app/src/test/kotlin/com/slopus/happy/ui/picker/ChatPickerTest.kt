package com.slopus.happy.ui.picker

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.node
import com.slopus.happy.ui.picker.ChatDestination.Agent
import com.slopus.happy.ui.picker.ChatDestination.Channel
import com.slopus.happy.ui.picker.ChatDestination.Person
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.ZoneOffset
import java.util.Locale

/** The chat picker: whose order it keeps, what it finds and says, and how it is laid out. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ChatPickerTest {
    @get:Rule val rule = createComposeRule()
    private val fixtures = ChatPickerFixtures
    private val general = Channel("c-general")

    @Test
    fun itListsTheSidebarsOwnChatsInItsOrder() {
        val order = fixtures.content().order
        assertEquals("pinned, with no page and no bot", listOf(general), order.pinned)
        assertEquals(
            "a split is its two, and only what takes a forward is there",
            listOf(Channel("d-grace"), Channel("c-design"), Channel("d-group"), Channel("c-releases"), Channel("c-random")), order.recent,
        )
        assertEquals("the chat it is in is left out", emptyList<ChatDestination>(), fixtures.content(leftOut = general).order.pinned)
        val agents = fixtures.content(ChatPickerKinds.MessagingAndAgents).order
        assertEquals(listOf(general, Agent("a-happy")), agents.pinned)
        assertEquals("mixed as the sidebar has them, an automaton as a chat and a Space not at all", listOf(Agent("a-task"), Channel("d-grace"), Channel("c-design"), Agent("a-digest"), Channel("d-group"), Channel("c-releases"), Channel("c-random")), agents.recent)
        assertTrue("a subtask is no chat of the sidebar's", Agent("a-sub") !in agents.pinned + agents.recent)
        // One the layout hasn't placed yet stands on top of the recents, as home draws it.
        val unplaced = fixtures.space.copy(recents = fixtures.space.recents - "channel:c-random")
        assertEquals(Channel("c-random"), fixtures.content(space = unplaced).order.recent.first())
    }

    @Test
    fun withNoLayoutTheLatestIsFirstAndTheHiddenAreNotListed() {
        val order = fixtures.content(space = null).order
        assertEquals(emptyList<ChatDestination>(), order.pinned)
        assertEquals(listOf(general, Channel("d-group"), Channel("d-grace"), Channel("c-design"), Channel("c-releases"), Channel("c-random")).sortedBy { it.channelId }, order.recent.map { it as Channel }.sortedBy { it.channelId })
        val at = order.recent.map { fixtures.content().chats.getValue(it).at!! }
        assertEquals(at.sortedDescending(), at)
    }

    @Test
    fun searchFindsEveryChatBestFirstThenPeopleWithNone() {
        val content = fixtures.content(leftOut = general)
        fun found(query: String) = content.found(query).let { (chats, people) -> chats.map { it.destination } to people.map { it.destination } }
        assertEquals("the chat it is in, by its name", listOf(general) to emptyList<ChatDestination>(), found("#gene"))
        assertEquals("one hidden from the sidebar", listOf(Channel("c-hidden")), found("archive").first)
        val gra = found("gra")
        assertEquals("a direct message before a group", listOf(Channel("d-grace"), Channel("d-group")), gra.first)
        assertEquals("Grace has one already, Graham doesn't", listOf(Person("u-graham")), gra.second)
        assertEquals(emptyList<ChatDestination>() to emptyList<ChatDestination>(), found("zebra"))
        assertEquals("never the reader", emptyList<ChatDestination>(), found("ada").second)
    }

    @Test
    fun anAutomatonNobodySharedIsFoundByItsName() {
        val automata = listOf(
            AutomatonInfo("au1", "Weekly digest", "a-digest"), AutomatonInfo("au2", "Release captain", "a-release"),
            AutomatonInfo("au3", "Release archive", "a-old", archived = true), AutomatonInfo("au4", "Release unseen", null),
        )
        fun found(kinds: ChatPickerKinds, query: String) = fixtures.content(kinds, automata = automata).found(query).first.map { it.destination }
        assertEquals(listOf(Agent("a-release")), found(ChatPickerKinds.MessagingAndAgents, "release c"))
        assertEquals("the shared one once", listOf(Agent("a-digest")), found(ChatPickerKinds.MessagingAndAgents, "digest"))
        assertTrue("none archived, none without a conversation", found(ChatPickerKinds.MessagingAndAgents, "release").none { it == Agent("a-old") })
        assertEquals("only where agents take forwards", emptyList<ChatDestination>(), found(ChatPickerKinds.Messaging, "release c"))
        assertTrue("home doesn't list it", Agent("a-release") !in fixtures.content(ChatPickerKinds.MessagingAndAgents, automata = automata).order.recent)
    }

    @Test
    fun theLastLineSaysWhoAndWhat() {
        val chats = fixtures.content().chats
        fun detail(id: String) = chats.getValue(Channel(id)).detail
        assertEquals("Margaret: Shipping at five.", detail("c-general"))
        assertEquals("You: Photo", detail("c-design"))
        assertEquals("Deleted message", detail("c-random"))
        assertEquals("Happy: Three things are left before Thursday.", detail("c-releases"))
        assertNull("unknown", detail("d-group"))
        fun sticker(emoji: List<String>) = com.slopus.happy.ui.messaging.MessagingFixtures.line("c", 1, "u-grace", "", 0).copy(
            attachments = listOf(com.slopus.happy.messaging.MessagingFile.of(com.slopus.happy.ui.stickers.StickerFixtures.wand.copy(emoji = emoji))),
        )
        assertEquals("its first emoji and the word, never its description", "Grace: ✨ Sticker", fixtures.words().preview(sticker(listOf("✨", "🎉"))))
        assertEquals("Grace: 🎉 Sticker", fixtures.words().preview(sticker(emptyList())))
        val joined = com.slopus.happy.ui.messaging.MessagingFixtures.line("c", 1, "u-grace", "raw", 0)
            .copy(service = com.slopus.happy.messaging.ServiceMessage(com.slopus.happy.messaging.ServiceMessage.JOINED, "u-grace"))
        assertEquals("Grace Hopper joined the server.", fixtures.words().preview(joined))
    }

    @Test
    fun aTimeIsAsShortAsItCanBe() {
        val times = ChatTimes(Locale.US, false, ZoneOffset.UTC) { _, skeleton -> mapOf("hm" to "h:mm a", "EEE" to "EEE", "MMMd" to "MMM d", "yMd" to "M/d/yyyy").getValue(skeleton) }
        val now = 1_755_400_000_000L // Sunday, 17 August 2025, 03:06 UTC
        assertEquals("3:06 AM", times.words(now, now))
        assertEquals("Sat", times.words(now - 4 * 3_600_000, now))
        assertEquals("Aug 7", times.words(now - 10 * 86_400_000L, now))
        assertEquals("8/17/2024", times.words(now - 365 * 86_400_000L, now))
    }

    private fun show(content: ChatPickerContent = fixtures.content(leftOut = general), onPick: (ChatDestination) -> Unit = {}, working: ChatDestination? = null) = rule.setHappyContent {
        CompositionLocalProvider(LocalNow provides { fixtures.NOW }) { ChatPickerScreen("Forward to…", content, onPick, {}, working) }
    }

    private fun row(destination: ChatDestination) = rule.node(ChatPickerTags.chat(destination))
    private fun inRow(destination: ChatDestination, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChatPickerTags.chat(destination))), useUnmergedTree = true)

    @Test
    fun itsRowsAreHomesWithALineEachAndTheKeyboardStaysDown() {
        val picked = mutableListOf<ChatDestination>()
        show(onPick = { picked += it })
        rule.node(ChatPickerTags.SEARCH).assertIsNotFocused()
        assertDp("16 in", 16, rule.node(ChatPickerTags.SEARCH).bounds.left)
        rule.onNodeWithText("Pinned", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithText("Recent", useUnmergedTree = true).assertExists()
        assertDp("13 + 22 + 18 + 13", 66, row(Channel("d-grace")).bounds.height)
        assertDp("as tall with its last line unknown", 66, row(Channel("d-group")).bounds.height)
        inRow(Channel("d-group"), AgentHomeTags.ROW_DETAIL).assertDoesNotExist()
        val time = inRow(Channel("d-grace"), AgentHomeTags.ROW_TIME).bounds
        assertDp("at the row's end", 411 - 32, time.right)
        assertTrue("on the name's line", time.bottom <= inRow(Channel("d-grace"), AgentHomeTags.ROW_DETAIL).bounds.top + androidx.compose.ui.unit.Dp(1f))
        rule.onNode(hasTestTag(ChatPickerTags.chat(Channel("d-grace"))) and androidx.compose.ui.test.hasAnyDescendant(androidx.compose.ui.test.hasClickAction()), useUnmergedTree = true).assertExists()
        row(Channel("c-design")).performClick()
        assertEquals(listOf<ChatDestination>(Channel("c-design")), picked)
    }

    @Test
    fun theOrderHoldsStillWhileItIsUp() {
        var content by mutableStateOf(fixtures.content())
        rule.setHappyContent { ChatPickerScreen("Forward to…", content, {}, {}) }
        val before = row(Channel("c-random")).bounds.top
        content = fixtures.content(space = fixtures.space.copy(recents = listOf("channel:c-random") + (fixtures.space.recents - "channel:c-random")))
        rule.waitForIdle()
        assertEquals(before, row(Channel("c-random")).bounds.top)
    }

    @Test
    fun typingFindsAndSaysWhenThereIsNothing() {
        val picked = mutableListOf<ChatDestination>()
        show(onPick = { picked += it })
        rule.node(ChatPickerTags.SEARCH).performTextInput("gra")
        rule.onNodeWithText("People", useUnmergedTree = true).assertExists()
        rule.onAllNodesWithTag(ChatPickerTags.chat(Channel("c-design")), useUnmergedTree = true).assertCountEquals(0)
        row(Person("u-graham")).performClick()
        assertEquals(listOf<ChatDestination>(Person("u-graham")), picked)
        rule.node(ChatPickerTags.SEARCH).performTextReplacement("zebra")
        rule.onNodeWithText("No chats found", useUnmergedTree = true).assertExists()
    }

    @Test
    fun oneOnItsWayTakesNoSecondTap() {
        val picked = mutableListOf<ChatDestination>()
        show(onPick = { picked += it }, working = Channel("d-grace"))
        inRow(Channel("d-grace"), AgentHomeTags.ROW_TIME).assertDoesNotExist()
        row(Channel("c-design")).performClick()
        assertTrue(picked.isEmpty())
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun atTwiceTheTextSizeBothLinesAreWhole() {
        show()
        val whole = row(Channel("d-grace")).bounds
        val name = rule.onNode(androidx.compose.ui.test.hasText("Grace Hopper") and hasAnyAncestor(hasTestTag(ChatPickerTags.chat(Channel("d-grace")))), useUnmergedTree = true).bounds
        val line = inRow(Channel("d-grace"), AgentHomeTags.ROW_DETAIL).bounds
        // Android 14 scales larger text less than twice: the row is as tall as its lines came out, not as their sum in sp.
        assertTrue("$name in $whole", name.top.value >= whole.top.value + 8)
        assertTrue("$line in $whole", line.bottom.value <= whole.bottom.value - 8)
        assertTrue(line.top >= name.bottom - androidx.compose.ui.unit.Dp(1f))
    }

    @Test
    fun anEmptySidebarSaysSo() {
        show(chatPickerContent(ChatPickerKinds.Messaging, AgentFeed.Empty, com.slopus.happy.messaging.MessagingList(true, emptyList(), true), null, fixtures.people, fixtures.ME, fixtures.words()))
        rule.node(ChatPickerTags.EMPTY).assertExists()
        rule.node(ChatPickerTags.SEARCH).assertHasClickAction()
    }
}

/** The picker as pictures, with `HAPPY_SHOTS_DIR` set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChatPickerShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean = false, query: String? = null, kinds: ChatPickerKinds = ChatPickerKinds.Messaging) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val content = ChatPickerFixtures.content(kinds, leftOut = Channel("c-releases"))
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalNow provides { ChatPickerFixtures.NOW }) { ChatPickerScreen("Forward to…", content, {}, {}) } }
        fun settle() = repeat(20) { rule.waitForIdle(); Thread.sleep(40); org.robolectric.shadows.ShadowLooper.idleMainLooper() }
        settle()
        if (query != null) { rule.node(ChatPickerTags.SEARCH).performTextInput(query); settle() }
        File(dir, "$name${if (dark) "-dark" else ""}.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun picker() = shot("forward-picker")
    @Test fun pickerDark() = shot("forward-picker", dark = true)
    @Test @Config(qualifiers = PHONE, fontScale = 2f) fun pickerLarge() = shot("forward-picker-large-text")
    @Test fun search() = shot("forward-picker-search", query = "gra")
    @Test fun mixed() = shot("forward-picker-mixed", kinds = ChatPickerKinds.MessagingAndAgents)
    @Test fun mixedDark() = shot("forward-picker-mixed", dark = true, kinds = ChatPickerKinds.MessagingAndAgents)
}
