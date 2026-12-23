package com.slopus.happy.ui.presence

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentProfileState
import com.slopus.happy.agent.MemberProfile
import com.slopus.happy.agent.MemberProfileSource
import com.slopus.happy.agent.MemberProfileUser
import com.slopus.happy.agent.WireProfile
import com.slopus.happy.connection.LinkState
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.presence.PersonNow
import com.slopus.happy.presence.Presence
import com.slopus.happy.presence.UserStatus
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.DeliveryTags
import com.slopus.happy.ui.connection.AgentPagesTags
import com.slopus.happy.ui.connection.AgentProfileScreen
import com.slopus.happy.ui.connection.MemberProfileScreen
import com.slopus.happy.ui.connection.MemberProfileTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.messaging.MessagingFixtures
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

/** Whether a person is online and what they are up to, in a DM's title and their profile; the reader's own status; and "with AI" on what an agent sent. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PresenceLayoutTest {
    @get:Rule val rule = createComposeRule()

    private var clock by mutableLongStateOf(MessagingFixtures.NOW)

    private fun show(content: @Composable () -> Unit) = rule.setHappyContent { CompositionLocalProvider(LocalNow provides { clock }, content = content) }

    private fun line() = rule.node(ConversationScreenTags.STATUS)
    private fun missing(tag: String) = rule.onNode(hasTestTag(tag), useUnmergedTree = true).assertDoesNotExist()

    @Test
    fun aDirectMessagesTitleHasTheirStatusAndTheLineTheirPresence() {
        var person by mutableStateOf<PersonNow?>(null)
        show { ChannelScreen(MessagingFixtures.direct, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), person = person) }
        // Nothing known (an older server): their role, as before.
        line().assertTextEquals("Compilers")
        missing(ConversationScreenTags.TITLE_MARK)
        val title = rule.node(ConversationScreenTags.TITLE).bounds
        person = PresenceFixtures.online
        rule.waitForIdle()
        line().assertTextEquals("online")
        person = PresenceFixtures.away
        rule.waitForIdle()
        line().assertTextEquals("last seen 5 minutes ago")
        person = PresenceFixtures.away.copy(status = PresenceFixtures.vacation)
        rule.waitForIdle()
        line().assertTextEquals("last seen 5 minutes ago · On vacation until Monday")
        rule.node(ConversationScreenTags.TITLE_MARK).assertTextEquals("🌴")
        val marked = rule.node(ConversationScreenTags.TITLE).bounds
        assertEquals("the name holds still", title.left to title.top, marked.left to marked.top)
        assertTrue("the emoji after it", rule.node(ConversationScreenTags.TITLE_MARK).bounds.left >= marked.right)
        // Never seen: no presence is said, and the status still is.
        person = PersonNow(Presence(false, null), UserStatus(text = "Away"))
        rule.waitForIdle()
        line().assertTextEquals("Away")
        missing(ConversationScreenTags.TITLE_MARK)
    }

    @Test
    fun typingAndTheLinkTakeTheLineOverWhileTheyLast() {
        var typing by mutableStateOf(listOf("Grace"))
        var link by mutableStateOf(LinkState.Online)
        show { ChannelScreen(MessagingFixtures.direct, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), typing = typing, person = PresenceFixtures.online, link = link) }
        rule.onNode(hasTestTag(ConversationScreenTags.STATUS) and hasText("Grace", substring = true), useUnmergedTree = true).assertExists()
        link = LinkState.Connecting
        rule.waitForIdle()
        rule.onNode(hasText("Connecting", substring = true) and hasAnyAncestor(hasTestTag(ConversationScreenTags.BAR)), useUnmergedTree = true).assertExists()
        link = LinkState.Online
        typing = emptyList()
        rule.waitForIdle()
        line().assertTextEquals("online")
    }

    @Test
    fun aGroupAndAChannelKeepWhatTheySaid() {
        var view by mutableStateOf<ChannelView>(MessagingFixtures.groupDm)
        var person by mutableStateOf<PersonNow?>(null)
        show { ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), person = person) }
        fun words() = line().fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString("")
        for (next in listOf(MessagingFixtures.groupDm, MessagingFixtures.general)) {
            view = next
            person = null
            rule.waitForIdle()
            val before = words()
            person = PresenceFixtures.online.copy(status = PresenceFixtures.vacation)
            rule.waitForIdle()
            assertEquals(before, words())
            missing(ConversationScreenTags.TITLE_MARK)
        }
    }

    @Test
    fun lastSeenMovesOnWhileItIsOnScreen() {
        val seen = MessagingFixtures.NOW - 50_000
        show { ChannelScreen(MessagingFixtures.direct, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), person = PersonNow(Presence(false, seen))) }
        line().assertTextEquals("last seen just now")
        clock = seen + 60_000
        rule.mainClock.advanceTimeBy(10_100)
        rule.waitForIdle()
        line().assertTextEquals("last seen 1 minute ago")
        clock = seen + 120_000
        rule.mainClock.advanceTimeBy(60_100)
        rule.waitForIdle()
        line().assertTextEquals("last seen 2 minutes ago")
    }

    @Test
    fun lastSeenIsSaidInTheContractsWords() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val zone = ZoneId.of("America/New_York")
        fun at(day: Int, hour: Int, minute: Int, year: Int = 2026) = ZonedDateTime.of(year, 12, day, hour, minute, 0, 0, zone).toInstant().toEpochMilli()
        val now = at(23, 20, 0)
        // The clock's narrow space before PM is the platform's.
        fun words(at: Long) = lastSeenWords(context, Locale.US, at, now, zone).replace('\u202F', ' ')
        assertEquals("last seen just now", words(now - 1_000))
        assertEquals("last seen 1 minute ago", words(now - 60_000))
        assertEquals("last seen 5 minutes ago", words(now - 5 * 60_000))
        assertEquals("last seen at 3:42 PM", words(at(23, 15, 42)))
        assertEquals("last seen yesterday at 3:42 PM", words(at(22, 15, 42)))
        assertEquals("last seen Dec 12", words(at(12, 9, 0)))
        assertEquals("last seen Dec 12, 2025", words(at(12, 9, 0, year = 2025)))
    }

    private fun at(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true)
    private fun foot(id: String) = at(id, DeliveryTags.TIME).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString("")

    @Test
    fun withAiStandsBesideTheTimeInEveryBubbleAnAgentSent() {
        show { ChannelScreen(PresenceFixtures.sentWithAi.copy(messages = PresenceFixtures.sentWithAi.messages.take(5)), MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }
        assertTrue("a plain one isn't marked: ${foot("m1")}", "with AI" !in foot("m1"))
        for (id in listOf("m2", "m3", "m4", "m5")) assertTrue("$id, consecutive ones too: ${foot(id)}", foot(id).startsWith("with AI · "))
        assertTrue(foot("m5").startsWith("with AI · (edited) "))
    }

    @Test
    fun withAiStaysOnAPhotoAForwardAndAQuote() {
        val view = PresenceFixtures.sentWithAi.copy(messages = PresenceFixtures.sentWithAi.messages.filter { it.id in setOf("m2", "m6", "m7", "m8") })
        show { ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), media = MessagingFixtures.media(view)) }
        assertTrue("a photo alone: ${foot("m6")}", foot("m6").startsWith("with AI · "))
        fun says(id: String, words: String) = rule.onNode(hasText(words, substring = true) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true).assertExists()
        says("m7", "Linus Torvalds (with AI)")
        assertTrue("the forward itself is the person's own", "with AI" !in foot("m7"))
        says("m8", "Grace Hopper (with AI)")
    }

    @Test
    fun aStickerIsMarkedToo() {
        val fixture = com.slopus.happy.ui.stickers.StickerFixtures
        val view = fixture.channel.copy(messages = fixture.messages.map { it.copy(viaAgent = com.slopus.happy.messaging.ViaAgent("a1")) })
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        show {
            CompositionLocalProvider(com.slopus.happy.ui.stickers.LocalStickers provides fixture.ui(context)) {
                ChannelScreen(view, fixture.ME, fixture.people, ChannelScreenActions())
            }
        }
        val feet = rule.onAllNodes(hasTestTag(DeliveryTags.TIME), useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString("") }
        assertTrue("some show", feet.isNotEmpty())
        assertEquals("every one marked", emptyList<String>(), feet.filterNot { it.startsWith("with AI · ") })
    }

    private fun profile(person: PersonNow?) = @Composable {
        MemberProfileScreen(
            MemberProfileSource.State.Loaded(MemberProfile(user = MemberProfileUser("u1", "Grace Hopper", role = "Compilers"))), null,
            onOpenTask = {}, onRetry = {}, onBack = {}, now = MessagingFixtures.NOW, person = person,
        )
    }

    @Test
    fun aProfileSaysWhetherTheyAreHereAndTheirStatus() {
        var person by mutableStateOf<PersonNow?>(PresenceFixtures.online.copy(status = PresenceFixtures.vacation))
        show { profile(person)() }
        rule.node(MemberProfileTags.PRESENCE).assertTextEquals("online")
        rule.node(MemberProfileTags.STATUS).assertTextEquals("🌴 On vacation until Monday")
        person = PresenceFixtures.away
        rule.waitForIdle()
        rule.node(MemberProfileTags.PRESENCE).assertTextEquals("last seen 5 minutes ago")
        missing(MemberProfileTags.STATUS)
        person = PersonNow(Presence(false, null))
        rule.waitForIdle()
        missing(MemberProfileTags.PRESENCE)
    }

    @Test
    fun theReadersOwnProfileOffersAStatusOnlyWhereTheServerKeepsThem() {
        var state by mutableStateOf(AgentProfileState(profile = WireProfile(name = "Ada Lovelace")))
        var served by mutableStateOf(false)
        var opened = 0
        show { AgentProfileScreen("me", state, null, {}, {}, {}, {}, onStatus = if (served) ({ opened++ }) else null) }
        missing(AgentPagesTags.STATUS)
        served = true
        rule.waitForIdle()
        rule.onNodeWithText("Set a status").performClick()
        assertEquals(1, opened)
        state = PresenceFixtures.profile
        rule.waitForIdle()
        rule.onNodeWithText("🌴 On vacation until Monday").assertExists()
    }

    private val saved = mutableListOf<UserStatus?>()
    private fun editor(status: UserStatus?) = show { StatusEditorForm(status, PresenceFixtures.emoji, onUsed = {}, onSave = { saved += it }) }

    @Test
    fun aStatusIsAnEmojiAndWords() {
        editor(null)
        missing(StatusEditorTags.CLEAR)
        rule.node(StatusEditorTags.SAVE).performClick()
        assertEquals("nothing to save yet", emptyList<Any?>(), saved)
        rule.onNode(hasText("😀") or androidx.compose.ui.test.hasContentDescription("😀")).performClick()
        rule.node(StatusEditorTags.TEXT).performTextInput(" Heads down ")
        rule.waitForIdle()
        rule.node(StatusEditorTags.SAVE).performClick()
        assertEquals(listOf<UserStatus?>(UserStatus("😀", "Heads down")), saved)
    }

    @Test
    fun aStatusLosesItsEmojiOrGoesWhole() {
        editor(PresenceFixtures.vacation)
        rule.node(StatusEditorTags.EMOJI).performClick()
        rule.node(StatusEditorTags.SAVE).performClick()
        rule.node(StatusEditorTags.CLEAR).performClick()
        assertEquals(listOf(UserStatus(null, "On vacation until Monday"), null), saved)
    }
}
