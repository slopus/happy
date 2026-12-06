package com.slopus.happy.ui.messaging

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.longClick
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.Wire
import com.slopus.happy.messaging.ChannelNames
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.SpanStyle
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.conversation.ConversationRowTags
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.messaging.MessagingDraftFile
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeLayoutTest
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.autocomplete.AutocompleteTags
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationComposerSpec
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Happy Messaging's home rows, a channel's page and its composer, against
 * MessagingHomeSpec and ChannelSpec: home's 48 rows whatever the unread
 * state, "99+", the dot for marked unread, the divider at the first unread,
 * runs under one face, and mentions picked from the members.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class MessagingLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val opened = mutableListOf<String>()
    private val leaves = mutableListOf<String>()
    private val levels = mutableListOf<Pair<String, NotifyLevel>>()
    private val messaging = MessagingRowActions(
        onOpen = { opened += it }, onCreate = {}, onBrowse = {}, onNewDm = {},
        onMarkRead = {}, onMarkUnread = {}, onLeave = { leaves += it }, onNotify = { id, level -> levels += id to level },
    )
    private val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Acme", agent = true, active = true)))

    private fun feed(list: MessagingList = MessagingFixtures.list): AgentFeed {
        // The reader is the bootstrap's own profile.
        val bootstrap = JsonObject(Wire.bootstrap(bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1")))) + ("profile" to buildJsonObject { put("userId", MessagingFixtures.ME) }))
        return AgentFeed.derive(AgentHomeLayoutTest.catalog(bootstrap), users = MessagingFixtures.people, messaging = list)
    }

    private fun showHome(feed: AgentFeed = feed()) = rule.setHappyContent {
        AgentHomeScreen("Acme", feed, AgentLinkStatus.Connected, accounts, AgentHomeActions({}, {}, {}, {}, {}, {}, messaging = messaging))
    }

    private fun inRow(key: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(AgentHomeTags.row(key))), useUnmergedTree = true)

    @Test
    fun channelsAndDirectMessagesAreTitledSectionsOfHomeRows() {
        val rows = feed().rows
        val channels = rows.filterIsInstance<AgentFeedRow.Channel>().map { it.name }
        assertEquals("channels by name", listOf("design", "general", "random", "releases"), channels)
        val dms = rows.filterIsInstance<AgentFeedRow.DirectMessage>()
        assertEquals("the newest DM first", listOf("d-grace", "d-group"), dms.map { it.channelId })
        assertEquals("a DM names everyone but the reader", listOf("u-grace", "u-linus", "u-margaret"), dms[1].people.map { it.id })
        showHome()
        rule.node(MessagingTags.sectionTitle("channels")).assertExists()
        rule.onNodeWithText("Channels").assertExists()
        rule.onNodeWithText("Direct messages").assertExists()
    }

    @Test
    fun defaultChannelComesFirstAfterReadingTheCache() {
        val channel = com.slopus.happy.messaging.Channel.parse(buildJsonObject {
            put("id", "c-humans")
            put("name", "humans")
            put("kind", "channel")
            put("visibility", "public")
            put("isDefault", true)
        })!!
        val legacy = com.slopus.happy.messaging.Channel.parse(buildJsonObject {
            put("id", "c-aardvark")
            put("name", "aardvark")
        })!!
        assertTrue(channel.isDefault)
        assertEquals(false, legacy.isDefault)
        val fixture = MessagingFixtures.list.channels.first { !it.channel.isDm }
        val list = MessagingFixtures.list.let { it.copy(channels = it.channels + fixture.copy(channel = legacy) + fixture.copy(channel = channel)) }
        val cached = com.slopus.happy.messaging.MessagingSource.fromJson(com.slopus.happy.messaging.MessagingSource.toJson(list))!!
        assertEquals(listOf("humans", "aardvark", "design", "general", "random", "releases"), feed(cached).rows.filterIsInstance<AgentFeedRow.Channel>().map { it.name })
    }

    @Test
    fun anUnreadCountNeverChangesARowsHeight() {
        showHome()
        for (key in listOf("channel-c-general", "channel-c-design", "channel-c-random", "channel-c-releases", "dm-d-grace", "add-channels")) {
            assertDp("$key keeps home's 48 row", 48, rule.node(AgentHomeTags.row(key)).bounds.height)
        }
        // Past 99 the count reads 99+; 150 here.
        inRow("channel-c-design", MessagingTags.BADGE).assertExists()
        assertEquals("99+", MessagingHomeSpec.count(150))
        assertEquals("3", MessagingHomeSpec.count(3))
        // The badge is silent; the row says how many in words.
        rule.onNode(hasStateDescription("2 mentions") and hasAnyAncestor(hasTestTag(AgentHomeTags.row("channel-c-design")))).assertExists()
        // Marked unread with no count: home's dot in its status slot, no count.
        inRow("channel-c-random", AgentHomeTags.ROW_DOT).assertExists()
        rule.onAllNodes(hasTestTag(MessagingTags.BADGE) and hasAnyAncestor(hasTestTag(AgentHomeTags.row("channel-c-random"))), useUnmergedTree = true).assertCountEquals(0)
        // Read: neither.
        rule.onAllNodes(hasTestTag(MessagingTags.BADGE) and hasAnyAncestor(hasTestTag(AgentHomeTags.row("channel-c-releases"))), useUnmergedTree = true).assertCountEquals(0)
        val badge = inRow("channel-c-general", MessagingTags.BADGE).bounds
        val row = rule.node(AgentHomeTags.row("channel-c-general")).bounds
        assertDp("the badge 20 high", MessagingHomeSpec.badgeHeight, badge.height)
        assertDp("the badge centred down the row", (row.top + row.bottom) / 2, (badge.top + badge.bottom) / 2)
    }

    @Test
    fun aRowOpensItsChannelAndItsHoldOffersReadNotificationsAndLeave() {
        showHome()
        rule.node(AgentHomeTags.row("channel-c-general")).performClick()
        assertEquals(listOf("c-general"), opened)
        inRow("channel-c-releases", AgentHomeTags.ROW_TITLE).performTouchInput { longClick() }
        rule.node(MessagingTags.MARK_UNREAD).assertExists()
        rule.node(MessagingTags.LEAVE).performClick()
        assertEquals(listOf("c-releases"), leaves)
        // A DM is never left.
        inRow("dm-d-grace", AgentHomeTags.ROW_TITLE).performTouchInput { longClick() }
        rule.node(MessagingTags.MARK_READ).assertExists()
        rule.onAllNodesWithTag(MessagingTags.LEAVE, useUnmergedTree = true).assertCountEquals(0)
        rule.node(MessagingTags.NOTIFICATIONS).performClick()
        rule.node(MessagingTags.notify(NotifyLevel.None)).performClick()
        assertEquals(listOf("d-grace" to NotifyLevel.None), levels)
    }

    @Test
    fun aServerWithoutMessagingHasNoSections() {
        val rows = feed(MessagingList(available = false, loaded = true)).rows
        assertTrue(rows.none { it is AgentFeedRow.Channel || it is AgentFeedRow.MessagingAdd })
    }

    private var sent = mutableListOf<Pair<String, List<String>>>()

    private fun showChannel(view: com.slopus.happy.messaging.ChannelView = MessagingFixtures.general) = rule.setHappyContent {
        ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onSend = { text, mentions -> sent += text to mentions }), onAddAttachments = {})
    }

    @Test
    fun aChannelsBarNamesItAndItsTopicAndItsComposerSaysWhereItWrites() {
        showChannel()
        rule.onNode(hasTestTag(ChannelTags.TITLE), useUnmergedTree = true).assertExists()
        rule.onNodeWithText("#general", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Company-wide announcements", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Message #general", useUnmergedTree = true).assertExists()
        rule.node(ConversationComposerTags.MORE).assertExists()
        val pill = rule.node(ConversationComposerTags.PILL).bounds
        assertDp("agent composer's 12 dp side inset", 12, pill.left)
        assertDp("agent composer's send button", ConversationComposerSpec.primary, rule.node(ChannelTags.SEND).bounds.width)
    }

    @Test
    fun theDividerStandsBeforeTheFirstUnreadAndRunsShareOneFace() {
        val items = channelRows(MessagingFixtures.general, MessagingFixtures.ME, { MessagingFixtures.people[it]?.name.orEmpty() }).rows.asReversed()
        val divider = items.indexOf(ConversationRow.UnreadDivider)
        assertEquals("the divider before seq 6", "m6", (items[divider + 1] as ConversationRow.User).messageId)
        val runs = items.filterIsInstance<ConversationRow.User>().associate { it.messageId to it.person?.startsGroup }
        assertEquals(true, runs["m1"])
        assertEquals("Grace's second line is in her run", false, runs["m2"])
        assertEquals(true, runs["m3"])
        assertEquals("a deleted message stays in its author's run", false, runs["m5"])
        assertEquals("the line after the divider starts a run", true, runs["m6"])
        assertTrue(items.first() is ConversationRow.Beginning)
        assertEquals(Delivery.Sending, (items.last() as ConversationRow.User).delivery)
        showChannel()
        rule.node(ChannelTags.DIVIDER).assertExists()
        rule.onNodeWithText("New messages", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("This message was deleted.", useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(MessageTags.USER_BUBBLE) and hasAnyAncestor(hasTestTag(ChannelTags.message("m7"))), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(MessageTags.USER_AUTHOR) and hasAnyAncestor(hasTestTag(ChannelTags.message("m7"))), useUnmergedTree = true).assertExists()
    }

    @Test
    fun aMentionIsPickedFromTheMembersAndSentAsTheirId() {
        showChannel()
        rule.node(ChannelTags.FIELD).performTextInput("Thanks @Gra")
        rule.node(ChannelTags.MENTIONS).assertExists()
        rule.onNode(hasTestTag(AutocompleteTags.ROW) and hasAnyDescendant(hasText("Grace Hopper")), useUnmergedTree = true).performClick()
        rule.node(ChannelTags.SEND).performClick()
        assertEquals(listOf("Thanks @Grace Hopper" to listOf("u-grace")), sent)
    }

    @Test
    fun attachmentOnlySendWaitsForTheUpload() {
        val file = MessagingFile("sha256:pdf", "Release notes.pdf", "application/pdf", 4096, MessagingFileKind.Document, pages = 3)
        val draft = mutableStateOf(listOf(MessagingDraftFile("one", file.name, fraction = .25f)))
        val attached = mutableListOf<String>()
        rule.setHappyContent {
            ChannelScreen(MessagingFixtures.general, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(),
                draftFiles = draft.value, onAddAttachments = {},
                onSendAttached = { text, _ -> attached += text; true })
        }
        rule.node(ConversationComposerTags.MORE).assertExists()
        rule.node(ConversationComposerTags.PICTURES).assertExists()
        rule.node(ChannelTags.SEND).assertIsNotEnabled()
        rule.runOnIdle { draft.value = listOf(MessagingDraftFile("one", file.name, uploaded = file)) }
        rule.node(ChannelTags.SEND).performClick()
        assertEquals(listOf(""), attached)
    }

    @Test
    fun photoGridUsesServerDimensionsAndDocumentShowsSizeAndPages() {
        val photo = MessagingFile("sha256:photo", "photo.jpg", "image/jpeg", 12_345, MessagingFileKind.Photo, width = 800, height = 400)
        val doc = MessagingFile("sha256:pdf", "Release notes.pdf", "application/pdf", 4096, MessagingFileKind.Document, pages = 3)
        val video = MessagingFile("sha256:video", "Demo.mp4", "video/mp4", 2_000_000, MessagingFileKind.Video, width = 960, height = 540, durationMs = 17_000)
        val original = MessagingFixtures.general
        val view = original.copy(messages = listOf(original.messages.last().copy(text = "", attachments = listOf(photo, photo.copy(name = "second.jpg"), video, doc))), dividerSeq = null, pending = emptyList())
        val row = channelRows(view, MessagingFixtures.ME, { it }).rows.first() as ConversationRow.User
        assertEquals(listOf("image", "image", "video", "file"), row.files.map { it.item.kind })
        assertEquals(2.0, row.files.first().item.let { it.width!! / it.height!! }, 0.0)
        showChannel(view)
        rule.node(ConversationRowTags.PICTURE).assertExists()
        rule.node(ConversationRowTags.MEDIA_FILE).assertExists()
        rule.onNodeWithText("Release notes.pdf", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("3 pages", substring = true, useUnmergedTree = true).assertExists()
    }

    @Test
    fun theReadersOwnMentionIsStrongerThanAnothers() {
        val blocks = channelMarkdown("**@Ada Lovelace** and @Linus Torvalds", listOf("u-ada", "u-linus"), MessagingFixtures.ME) { MessagingFixtures.people[it]!!.name }
        val spans = (blocks.single() as MarkdownBlock.Text).content
        assertTrue(SpanStyle.OwnMention in spans.first().styles)
        assertTrue(SpanStyle.Bold in spans.first().styles)
        assertTrue(SpanStyle.Mention in spans.last().styles)
        // A name in the words that wasn't picked is only words.
        val unpicked = channelMarkdown("@Grace Hopper", emptyList(), MessagingFixtures.ME) { "Grace Hopper" }
        assertTrue((unpicked.single() as MarkdownBlock.Text).content.single().styles.isEmpty())
    }

    @Test
    fun theMentionQueryIsTheAtWordAtTheCaret() {
        val source = ChannelMentionSuggestions(emptyList())
        fun at(text: String) = source.query(text, com.slopus.happy.autocomplete.TextSelection(text.length, text.length))
        assertEquals("@Gra", at("hi @Gra"))
        assertEquals("@", at("@"))
        assertNull(at("mail@example"))
        assertNull(at("no mention"))
        assertNull(at("/not-a-channel-command"))
    }

    @Test
    fun aChannelNameIsTurnedIntoOneAsItIsTyped() {
        assertEquals("plan-budget_2", ChannelNames.normalize("Plan Budget_2!"))
        assertEquals(80, ChannelNames.normalize("a".repeat(100)).length)
        assertTrue(ChannelNames.valid("ops"))
        assertTrue(!ChannelNames.valid(""))
    }

    @Test
    fun aGroupDmIsNamedByItsPeople() {
        showChannel(MessagingFixtures.groupDm)
        rule.onNodeWithText("Grace Hopper, Linus Torvalds", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Message Grace Hopper, Linus Torvalds", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("This is the very beginning of your conversation.", useUnmergedTree = true).assertExists()
    }
}
