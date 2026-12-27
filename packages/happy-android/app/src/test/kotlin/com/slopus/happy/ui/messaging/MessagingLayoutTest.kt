package com.slopus.happy.ui.messaging

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assert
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
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.click
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.Wire
import com.slopus.happy.messaging.ChannelChange
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelNames
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.ServiceSaid
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.SpanStyle
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.chat.PeerTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import org.robolectric.annotation.GraphicsMode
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
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MessagingLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val opened = mutableListOf<String>()
    private val leaves = mutableListOf<String>()
    private val levels = mutableListOf<Pair<String, NotifyLevel?>>()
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
        rule.node(com.slopus.happy.ui.connection.HomeSectionTags.title("channels")).assertExists()
        rule.node(com.slopus.happy.ui.connection.HomeSectionTags.add("channels")).assertExists()
        rule.node(com.slopus.happy.ui.connection.HomeSectionTags.add("dms")).assertExists()
        rule.onNodeWithText("Channels").assertExists()
        rule.onNodeWithText("Direct messages").assertExists()
    }

    @Test
    fun channelsAndDirectMessagesComeAboveTheBotsAsOnIos() {
        val bootstrap = JsonObject(
            Wire.bootstrap(
                bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
                tasks = listOf(Wire.task("t1", "Fix links", Wire.agent("at1"))),
                memberships = listOf(Wire.membership("t1", "1")),
                projects = listOf(Wire.project("p1", "Site", listOf(Wire.agent("ap1")))),
            ) + ("profile" to buildJsonObject { put("userId", MessagingFixtures.ME) }),
        )
        val rows = AgentFeed.derive(AgentHomeLayoutTest.catalog(bootstrap), users = MessagingFixtures.people, messaging = MessagingFixtures.list).rows
        fun at(predicate: (AgentFeedRow) -> Boolean) = rows.indexOfFirst(predicate).also { assertTrue("missing row", it >= 0) }
        val bot = at { it is AgentFeedRow.Conversation && it.agentId == "ab1" }
        val channels = at { it is AgentFeedRow.Section && it.section == AgentFeedSection.Channels }
        val dms = at { it is AgentFeedRow.Section && it.section == AgentFeedSection.DirectMessages }
        val task = at { it is AgentFeedRow.Conversation && it.agentId == "at1" }
        val project = at { it is AgentFeedRow.Folder && it.id == "p1" }
        assertTrue("Channels, then Direct messages, then the bots, Recent and projects: $rows", channels < dms && dms < bot && bot < task && task < project)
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
        for (key in listOf("channel-c-general", "channel-c-design", "channel-c-random", "channel-c-releases", "dm-d-grace")) {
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
    fun aMutedChannelStillHasItsBadgeAndCanPinTheInheritedLevel() {
        val general = MessagingFixtures.list["c-general"]!!
        val muted = general.copy(
            channel = general.channel.copy(defaultNotify = NotifyLevel.None),
            membership = general.membership.copy(notify = NotifyLevel.None, notifyInherited = true),
        )
        showHome(feed(MessagingFixtures.list.copy(channels = listOf(muted))))
        inRow("channel-c-general", MessagingTags.BADGE).assertExists()
        inRow("channel-c-general", AgentHomeTags.ROW_TITLE).performTouchInput { longClick() }
        rule.node(MessagingTags.NOTIFICATIONS).performClick()
        rule.node(MessagingTags.FOLLOW).assertExists()
        rule.node(MessagingTags.notify(NotifyLevel.None)).performClick()
        assertEquals(listOf("c-general" to NotifyLevel.None), levels)
    }

    @Test
    fun channelDefaultsAreSeparateFromPersonalChoicesAndOnlyForManagers() {
        val channel = MessagingFixtures.channel("c", "general").copy(defaultNotify = NotifyLevel.Mentions)
        val member = MessagingFixtures.joined(channel)
        val joined = mutableStateOf(member)
        val owner = mutableStateOf(false)
        val saves = mutableListOf<ChannelChange>()
        val actions = ChannelSettingsActions(onSave = { saves += it }, onNotify = { levels += "c" to it })
        rule.setHappyContent {
            ChannelSettingsScreen(ChannelView(joined.value), MessagingFixtures.ME, MessagingFixtures.people, false, null, actions, owner.value)
        }
        val all = ChannelPagesTags.defaultNotify(NotifyLevel.All)
        rule.node(all).assertDoesNotExist()
        rule.node(ChannelPagesTags.FOLLOW).performClick()
        assertEquals(listOf("c" to null), levels)
        owner.value = true
        rule.node(all).performClick()
        assertEquals(listOf(ChannelChange(defaultNotify = NotifyLevel.All)), saves)
        owner.value = false
        val admin = MessagingFixtures.joined(channel, admin = true)
        joined.value = admin.copy(membership = admin.membership.copy(notifyInherited = true))
        rule.node(all).assertExists()
        rule.node(ChannelPagesTags.notify(NotifyLevel.Mentions)).performScrollTo().performClick()
        assertEquals("c" to NotifyLevel.Mentions, levels.last())
        joined.value = MessagingFixtures.joined(channel.copy(defaultNotify = null), admin = true)
        rule.node(all).assertDoesNotExist()
        rule.node(ChannelPagesTags.FOLLOW).assertDoesNotExist()
        owner.value = true
        joined.value = MessagingFixtures.joined(MessagingFixtures.dm("d", "u-grace").copy(defaultNotify = NotifyLevel.All))
        rule.node(all).assertDoesNotExist()
        rule.node(ChannelPagesTags.FOLLOW).assertDoesNotExist()
    }

    @Test
    fun withNothingYetChannelsAndDirectMessagesStillOfferTheirPlus() {
        val bootstrap = JsonObject(Wire.bootstrap() + ("profile" to buildJsonObject { put("userId", MessagingFixtures.ME) }))
        showHome(AgentFeed.derive(AgentHomeLayoutTest.catalog(bootstrap), users = MessagingFixtures.people, messaging = MessagingList(available = true, loaded = true)))
        rule.node(com.slopus.happy.ui.connection.AgentHomeTags.EMPTY).assertDoesNotExist()
        rule.node(com.slopus.happy.ui.connection.HomeSectionTags.add("channels")).assertExists()
        rule.node(com.slopus.happy.ui.connection.HomeSectionTags.add("dms")).assertExists()
    }

    /** The server's layout never places what the reader hid, so a row for it would stand on top for good. */
    @Test
    fun whatTheReaderHidHasNoRow() {
        val list = MessagingFixtures.list.copy(channels = MessagingFixtures.list.channels.map {
            if (it.id == "d-group" || it.id == "c-random") it.copy(membership = it.membership.copy(hidden = true)) else it
        })
        val ids = feed(list).rows.mapNotNull { (it as? AgentFeedRow.Channel)?.channelId ?: (it as? AgentFeedRow.DirectMessage)?.channelId }
        assertEquals(setOf("c-general", "c-design", "c-releases", "d-grace"), ids.toSet())
        assertEquals(4, ids.size)
    }

    @Test
    fun aServerWithoutMessagingHasNoSections() {
        val rows = feed(MessagingList(available = false, loaded = true)).rows
        assertTrue(rows.none { it is AgentFeedRow.Channel || it is AgentFeedRow.DirectMessage })
    }

    private var sent = mutableListOf<Pair<String, List<String>>>()

    private var details = 0

    private val openedPeople = mutableListOf<String>()

    private fun showChannel(view: com.slopus.happy.messaging.ChannelView = MessagingFixtures.general, media: Boolean = false, rtl: Boolean = false) = rule.setHappyContent {
        // "Today" is the fixtures' own day.
        androidx.compose.runtime.CompositionLocalProvider(
            com.slopus.happy.ui.conversation.LocalNow provides { MessagingFixtures.NOW },
            androidx.compose.ui.platform.LocalLayoutDirection provides if (rtl) androidx.compose.ui.unit.LayoutDirection.Rtl else androidx.compose.ui.unit.LayoutDirection.Ltr,
        ) {
            ChannelScreen(
                view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onDetails = { details++ }, onSend = { text, mentions, _ -> sent += text to mentions }, onOpenPerson = { openedPeople += it }),
                onAddAttachments = {}, media = if (media) MessagingFixtures.media(view) else null,
            )
        }
    }

    private fun inMessage(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true)

    @Test
    fun aChannelsBarNamesItAndItsTopicAndItsComposerSaysWhereItWrites() {
        showChannel()
        rule.onNode(hasTestTag(ChannelTags.TITLE), useUnmergedTree = true).assertExists()
        rule.onNodeWithText("# general", useUnmergedTree = true).assertExists()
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
        assertTrue("the day's pill stands over its first message", items[1] is ConversationRow.Day && (items[2] as ConversationRow.User).messageId == "m1")
        assertEquals("one day, one pill", 1, items.count { it is ConversationRow.Day })
        assertEquals(Delivery.Sending, (items.last() as ConversationRow.User).delivery)
        showChannel()
        rule.node(ChannelTags.DIVIDER).assertExists()
        rule.onNodeWithText("Unread messages", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("This message was deleted.", useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(MessageTags.USER_BUBBLE) and hasAnyAncestor(hasTestTag(ChannelTags.message("m7"))), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(MessageTags.USER_AUTHOR) and hasAnyAncestor(hasTestTag(ChannelTags.message("m7"))), useUnmergedTree = true).assertExists()
    }

    @Test
    fun theBarIsTheAgentChatsAndItsTitleAndItsActionOpenTheDetails() {
        val shown = mutableStateOf(MessagingFixtures.general)
        rule.setHappyContent {
            ChannelScreen(shown.value, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onDetails = { details++ }))
        }
        val channel = listOf(ConversationScreenTags.BAR, ConversationScreenTags.BACK, ConversationScreenTags.TITLE, ConversationScreenTags.STATUS).map { rule.node(it).bounds }
        rule.node(ConversationScreenTags.TITLE_BUTTON).performClick()
        rule.node(ChannelTags.DETAILS).performClick()
        assertEquals("the title and the people action both open the details", 2, details)
        // A DM with one person: their name, and their role where the channel has its topic.
        rule.runOnIdle { shown.value = MessagingFixtures.direct }
        rule.waitForIdle()
        rule.onNode(hasTestTag(ConversationScreenTags.TITLE) and hasText("Grace Hopper"), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(ConversationScreenTags.STATUS) and hasText("Compilers"), useUnmergedTree = true).assertExists()
        val dm = listOf(ConversationScreenTags.BAR, ConversationScreenTags.BACK).map { rule.node(it).bounds }
        assertEquals("a DM's bar is the channel's", channel.take(2), dm)
        assertEquals("the title starts where the channel's does", channel[2].left, rule.node(ConversationScreenTags.TITLE).bounds.left)
        assertEquals("the title stands where the channel's does", channel[2].top, rule.node(ConversationScreenTags.TITLE).bounds.top)
        assertEquals("the status line stands where the channel's does", channel[3].top, rule.node(ConversationScreenTags.STATUS).bounds.top)
    }

    @Test
    fun theBarIsTheAgentChatsOwn() {
        val chat = mutableStateOf(false)
        val agent = com.slopus.happy.conversation.AgentInfo("a1", "w1", null, "general", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
        val rows = listOf(ConversationRow.Text("m:0", "Hello", com.slopus.happy.chat.markdown.parseMarkdown("Hello")))
        rule.setHappyContent {
            if (chat.value) {
                com.slopus.happy.ui.conversation.ConversationScreen(
                    com.slopus.happy.conversation.ConversationState(created = true, loaded = true, rows = rows, agent = agent),
                    com.slopus.happy.ui.conversation.ConversationScreenActions(),
                )
            } else {
                ChannelScreen(MessagingFixtures.general, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions())
            }
        }
        val channel = listOf(ConversationScreenTags.BAR, ConversationScreenTags.BACK, ConversationScreenTags.TITLE_BUTTON).map { rule.node(it).bounds }
        val channelTitle = rule.node(ConversationScreenTags.TITLE).bounds
        val channelStatus = rule.node(ConversationScreenTags.STATUS).bounds
        val channelAction = rule.node(ChannelTags.DETAILS).bounds
        rule.runOnIdle { chat.value = true }
        rule.waitForIdle()
        assertEquals("the bar and Back", channel.take(2), listOf(ConversationScreenTags.BAR, ConversationScreenTags.BACK).map { rule.node(it).bounds })
        val title = rule.node(ConversationScreenTags.TITLE).bounds
        assertEquals("the title's start", channelTitle.left, title.left)
        assertEquals("the title's top", channelTitle.top, title.top)
        assertEquals("the title's height", channelTitle.height, title.height)
        val status = rule.node(ConversationScreenTags.STATUS).bounds
        assertEquals("the status line's top", channelStatus.top, status.top)
        assertEquals("the status line's height", channelStatus.height, status.height)
        // The agent chat has no action (compose is home's alone); the channel's mirrors Back across the bar.
        val bar = channel[0]
        val back = channel[1]
        assertEquals("the action is Back's size", back.width, channelAction.width)
        assertEquals("the action stands where Back does", back.top, channelAction.top)
        assertEquals("the action is as far in from the end as Back is from the start", back.left - bar.left, bar.right - channelAction.right)
    }

    @Test
    fun anothersNameIsInTheirFirstBubbleAndTheirFaceBesideTheirLast() {
        val items = channelRows(MessagingFixtures.general, MessagingFixtures.ME, { MessagingFixtures.people[it]?.name.orEmpty() }).rows.asReversed()
        val ends = items.filterIsInstance<ConversationRow.User>().associate { it.messageId to it.person?.endsGroup }
        assertEquals("Grace's first line isn't her run's last", false, ends["m1"])
        assertEquals(true, ends["m2"])
        assertEquals("the reader's own run goes on in what they are sending", true, ends["m3"])
        assertEquals(false, ends["m4"])
        assertEquals("the divider ends the run before it", true, ends["m5"])
        showChannel()
        // The first of a run: the name inside the bubble, over the words; no face until the run's last.
        val bubble = inMessage("m1", MessageTags.USER_BUBBLE).bounds
        val name = inMessage("m1", MessageTags.USER_AUTHOR).bounds
        assertTrue("the name is inside the bubble", name.top >= bubble.top && name.bottom <= bubble.bottom && name.left >= bubble.left && name.right <= bubble.right)
        assertEquals("the name's box is 5 and its 2.5 drop under the bubble's top, its capitals where the words' would be", 7.5f, (name.top - bubble.top).value, 0.5f)
        assertDp("the name is 11 in, on the words' edge", 11, name.left - bubble.left)
        assertDp("the bubble starts after the face's lane: 12, 28 and 8", 48, bubble.left)
        assertDp("a named bubble: 5, the name's 18, 2, a line's 25 and 5", 55, inMessage("m7", MessageTags.USER_BUBBLE).bounds.height)
        rule.onNode(hasTestTag(ChannelTags.FACE) and hasAnyAncestor(hasTestTag(ChannelTags.message("m1"))), useUnmergedTree = true).assertDoesNotExist()
        // The last of the run: no name, the face 16 in and foot to foot with the bubble.
        inMessage("m2", MessageTags.USER_AUTHOR).assertDoesNotExist()
        val last = inMessage("m2", MessageTags.USER_BUBBLE).bounds
        val face = inMessage("m2", ChannelTags.FACE).bounds
        assertDp("the face is 12 in", 12, face.left)
        assertDp("the face is 28", 28, face.width)
        assertEquals("the face's foot is the bubble's", last.bottom, face.bottom)
        assertDp("every bubble of the run starts on the same edge", 48, last.left)
        assertDp("2 between a run's bubbles", 2, last.top - bubble.bottom)
        // Runs are 8 apart; the reader's own have no name and no face, and end 12 in, with no lane kept at their side.
        val mine = inMessage("m3", MessageTags.USER_BUBBLE).bounds
        assertDp("8 between runs", 8, mine.top - last.bottom)
        assertDp("the reader's own ends 12 in", 12, rule.node(ConversationScreenTags.SCREEN).bounds.right - mine.right)
        inMessage("m3", MessageTags.USER_AUTHOR).assertDoesNotExist()
        inMessage("m3", ChannelTags.FACE).assertDoesNotExist()
        // Every bubble says its time; an edited one says so on the same line, a deleted one stays one line high.
        inMessage("m1", com.slopus.happy.ui.chat.DeliveryTags.TIME).assertExists()
        rule.onNode(hasText("(edited)", substring = true) and hasTestTag(com.slopus.happy.ui.chat.DeliveryTags.TIME) and hasAnyAncestor(hasTestTag(ChannelTags.message("m4"))), useUnmergedTree = true).assertExists()
        assertEquals("a deleted message's bubble is a one line bubble's", inMessage("m2", MessageTags.USER_BUBBLE).bounds.height, inMessage("m5", MessageTags.USER_BUBBLE).bounds.height)
        // One line: the time is on the words' line, and the bubble has none of a paragraph's margins (5 + 25 + 5).
        assertDp("a one line bubble's height", 35, last.height)
        val time = inMessage("m2", com.slopus.happy.ui.chat.DeliveryTags.TIME).bounds
        assertDp("the time ends 11 in from the bubble's end", 11, last.right - time.right)
        assertTrue("the time is on the words' line, over the bubble's foot", time.bottom <= last.bottom - 5.dp && time.top >= last.top + 5.dp)
    }

    @Test
    fun theReadersOwnBubblesAreFilledAndOthersAreGray() {
        showChannel()
        val shot = rule.onRoot().captureToImage().asAndroidBitmap()
        val density = rule.density.density
        fun ground(id: String): Int {
            val b = inMessage(id, MessageTags.USER_BUBBLE).bounds
            return shot.getPixel(((b.left.value + 4) * density).toInt(), ((b.top.value + b.height.value / 2) * density).toInt())
        }
        val gray = com.slopus.happy.ui.chat.peerBubblePalette(com.slopus.happy.ui.theme.LightColors).background.toArgb()
        val blue = com.slopus.happy.ui.chat.OwnPeerBubble.background.toArgb()
        assertEquals("another's bubble is neutral", gray, ground("m1"))
        assertEquals("the reader's own is filled", blue, ground("m3"))
        // The wallpaper is the whole page, under the bar and the composer; its tile repeats, so the page isn't one colour.
        assertEquals(rule.node(ConversationScreenTags.SCREEN).bounds, rule.node(ChannelTags.WALLPAPER).bounds)
        val tones = HashSet<Int>()
        for (dp in 100..196) for (x in 0 until shot.width) tones += shot.getPixel(x, (dp * density).toInt())
        assertTrue("the tile's pattern shows between the bar and the first row", tones.size > 1)
    }

    @Test
    fun theAgentChatHasNoWallpaper() {
        val agent = com.slopus.happy.conversation.AgentInfo("a1", "w1", null, "general", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
        val rows = listOf(ConversationRow.Text("m:0", "Hello", com.slopus.happy.chat.markdown.parseMarkdown("Hello")))
        rule.setHappyContent {
            com.slopus.happy.ui.conversation.ConversationScreen(
                com.slopus.happy.conversation.ConversationState(created = true, loaded = true, rows = rows, agent = agent),
                com.slopus.happy.ui.conversation.ConversationScreenActions(),
            )
        }
        rule.onAllNodesWithTag(ChannelTags.WALLPAPER, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun aPersonsNameColourIsTheSameOnEveryPlatform() {
        // FNV-1a, 32 bits, over the ID's UTF-8, modulo seven: the offset basis itself for no bytes, and the known hash of "a".
        assertEquals((0x811C9DC5L % 7).toInt(), com.slopus.happy.ui.chat.PersonColors.index(""))
        assertEquals((0xE40C292CL % 7).toInt(), com.slopus.happy.ui.chat.PersonColors.index("a"))
        assertEquals((0xBF9CF968L % 7).toInt(), com.slopus.happy.ui.chat.PersonColors.index("foobar"))
        // The vectors every platform checks.
        val vectors = mapOf("a" to 5, "ab" to 2, "kirill" to 5, "user1" to 2, "user2" to 1, "u01a21f69ba9e7102" to 1, "zz9" to 1, "h\u00e9llo" to 4)
        for ((id, index) in vectors) assertEquals("the colour of $id", index, com.slopus.happy.ui.chat.PersonColors.index(id))
        // The colours themselves, in the palette's order, light and dark.
        val ids = (0 until 7).map { index -> (1..200).map { "u-author-$it" }.first { com.slopus.happy.ui.chat.PersonColors.index(it) == index } }
        fun hex(dark: Boolean) = ids.map { "%06X".format(com.slopus.happy.ui.chat.PersonColors.of(it, dark).toArgb() and 0xFFFFFF) }
        assertEquals(listOf("B93A32", "9C530F", "7A4FC0", "26763A", "17748A", "2768B3", "B03C78"), hex(false))
        assertEquals(listOf("FF8A80", "FFB067", "B79CFF", "7BD88F", "5FD4E3", "7DBBFF", "FF8FCB"), hex(true))
        // A row's name is coloured by its author's user ID, as the server gave it: not by their name, and not by a constant.
        val rows = channelRows(MessagingFixtures.general, MessagingFixtures.ME, { MessagingFixtures.people[it]?.name.orEmpty() }).rows.filterIsInstance<ConversationRow.User>()
        assertEquals(MessagingFixtures.general.messages.map { it.authorUserId }.toSet(), rows.filter { it.delivery == Delivery.Sent }.map { it.person!!.id }.toSet())
        // On the screen: each named bubble's name is drawn in its author's own colour.
        showChannel()
        val shot = rule.onRoot().captureToImage().asAndroidBitmap()
        for ((id, author) in listOf("m1" to "u-grace", "m4" to "u-linus", "m7" to "u-margaret")) {
            val box = inMessage(id, MessageTags.USER_AUTHOR).fetchSemanticsNode().boundsInRoot
            val want = com.slopus.happy.ui.chat.PersonColors.of(author, dark = false).toArgb()
            var found = false
            for (y in box.top.toInt() until box.bottom.toInt()) for (x in box.left.toInt() until box.right.toInt()) if (shot.getPixel(x, y) == want) found = true
            assertTrue("$author's name is in their colour, ${"%06X".format(want and 0xFFFFFF)}", found)
        }
    }

    @Test
    fun aDmWithOnePersonHasNoNamesAndNoFaces() {
        val rows = channelRows(MessagingFixtures.direct, MessagingFixtures.ME, { MessagingFixtures.people[it]?.name.orEmpty() }).rows
        assertTrue(rows.filterIsInstance<ConversationRow.User>().none { it.person!!.named })
        showChannel(MessagingFixtures.direct)
        rule.onAllNodesWithTag(MessageTags.USER_AUTHOR, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(ChannelTags.FACE, useUnmergedTree = true).assertCountEquals(0)
        assertDp("their bubble starts 12 in, with no lane for a face", 12, inMessage("m1", MessageTags.USER_BUBBLE).bounds.left)
        assertDp("the reader's own ends 12 in, as everywhere", 12, rule.node(ConversationScreenTags.SCREEN).bounds.right - inMessage("m3", MessageTags.USER_BUBBLE).bounds.right)
        // A group DM is a channel's.
        showGroup()
    }

    private fun showGroup() {
        val rows = channelRows(MessagingFixtures.groupDm, MessagingFixtures.ME, { MessagingFixtures.people[it]?.name.orEmpty() }).rows
        assertTrue(rows.filterIsInstance<ConversationRow.User>().all { it.person!!.named })
    }

    @Test
    fun picturesAloneAreTheBubbleWithTheirTimeInside() {
        val photo = MessagingFile("sha256:photo", "photo.jpg", "image/jpeg", 12_345, MessagingFileKind.Photo, width = 800, height = 400)
        val original = MessagingFixtures.general
        val view = original.copy(messages = listOf(original.messages.last().copy(text = "", attachments = listOf(photo))), dividerSeq = null, pending = emptyList())
        showChannel(view)
        inMessage("m7", MessageTags.USER_BUBBLE).assertDoesNotExist()
        val bubble = inMessage("m7", PeerTags.MEDIA).bounds
        val picture = inMessage("m7", ConversationRowTags.PICTURE).bounds
        val name = inMessage("m7", PeerTags.MEDIA_NAME).bounds
        assertEquals("the picture runs from edge to edge", bubble.left, picture.left)
        assertEquals("the picture runs from edge to edge", bubble.right, picture.right)
        assertEquals("the picture runs to the bubble's foot", bubble.bottom, picture.bottom)
        assertTrue("the name is in a bar over the picture", name.bottom <= picture.top && name.top >= bubble.top)
        val pill = inMessage("m7", PeerTags.PILL).bounds
        assertDp("the time is 6 in from the picture's end", 6, bubble.right - pill.right)
        assertDp("the time is 6 over the picture's foot", 6, bubble.bottom - pill.bottom)
        assertEquals("the face's foot is the picture's", bubble.bottom, inMessage("m7", ChannelTags.FACE).bounds.bottom)
        assertDp("the picture's bubble starts where every bubble does", 48, bubble.left)
        assertDp("the name is 11 in", 11, name.left - bubble.left)
    }

    @Test
    fun aPictureOpensInTheAgentChatsOwnViewer() {
        showChannel(MessagingFixtures.photos, media = true)
        val tile = rule.onAllNodes(hasTestTag(com.slopus.happy.ui.conversation.ConversationMediaTags.TILE), useUnmergedTree = true)[0]
        rule.waitUntil(5_000) {
            Thread.sleep(20)
            runCatching { tile.assertHasClickAction() }.isSuccess
        }
        tile.performTouchInput { click() }
        rule.waitForIdle()
        // The conversation's viewer, paging through every picture of the channel, with its close and share.
        rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.VIEWER).assertExists()
        rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.CLOSE).assertExists()
        rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.SHARE).assertExists()
        assertTrue(rule.onAllNodes(androidx.compose.ui.test.SemanticsMatcher("one of the channel's three") { it.config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.StateDescription)?.endsWith(" of 3") == true }, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.CLOSE).performClick()
        rule.waitForIdle()
        rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.VIEWER).assertDoesNotExist()
    }

    /** Every bubble, picture and file of the reader's own messages in [view], by message and what it is: its start and end edges in dp. */
    private fun ownEdges(view: com.slopus.happy.messaging.ChannelView): List<Triple<String, Float, Float>> {
        val ids = view.messages.filter { it.authorUserId == MessagingFixtures.ME }.map { it.id } + view.pending.map { it.id }
        val tags = listOf(MessageTags.USER_BUBBLE, PeerTags.MEDIA, ConversationRowTags.PICTURE)
        return ids.flatMap { id ->
            val found = tags.flatMap { tag ->
                rule.onAllNodes(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true).fetchSemanticsNodes().map { node ->
                    val box = node.boundsInRoot
                    Triple("$id ${tag.substringAfterLast('.')}", box.left / rule.density.density, box.right / rule.density.density)
                }
            }
            assertTrue("$id is on the screen", found.isNotEmpty())
            found
        }
    }

    @Test
    fun theReadersOwnEndOnOneLineInEveryConversationWhateverTheyHold() {
        val log = System.getenv("HAPPY_SHOTS_DIR")?.let { java.io.File(it, "own-edges.txt").also { file -> file.parentFile?.mkdirs(); file.writeText("") } }
        val shown = mutableStateOf(MessagingFixtures.general)
        val rtl = mutableStateOf(false)
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(
                com.slopus.happy.ui.conversation.LocalNow provides { MessagingFixtures.NOW },
                androidx.compose.ui.platform.LocalLayoutDirection provides if (rtl.value) androidx.compose.ui.unit.LayoutDirection.Rtl else androidx.compose.ui.unit.LayoutDirection.Ltr,
            ) { androidx.compose.runtime.key(shown.value.channel?.id, rtl.value) { ChannelScreen(shown.value, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) } }
        }
        val kinds = listOf("channel" to MessagingFixtures.general, "group DM" to MessagingFixtures.groupDm, "DM" to MessagingFixtures.direct)
        for (mirrored in listOf(false, true)) for ((kind, base) in kinds) for (attached in listOf(false, true)) {
            rule.runOnIdle {
                rtl.value = mirrored
                shown.value = MessagingFixtures.ownEdge(base, attached)
            }
            rule.waitForIdle()
            val screen = rule.node(ConversationScreenTags.SCREEN).bounds
            val row = screen.width.value
            val edges = ownEdges(shown.value)
            val title = "$kind, ${if (attached) "pictures and files" else "words"}${if (mirrored) ", right to left" else ""}"
            log?.appendText("$title (row $row dp)\n" + edges.joinToString("") { (what, left, right) -> "  %-22s start %.2f  end %.2f  width %.2f\n".format(what, left, right, right - left) })
            for ((what, left, right) in edges) {
                val gap = if (mirrored) left else row - right
                assertEquals("$title: $what ends 12 in", 12f, gap, 0.5f)
                assertTrue("$title: $what leaves 36 across from its side", right - left <= row - 48 + 0.5f)
            }
            if (!attached) {
                // As wide as its words: a word is a word wide, and a wrapped message stops at its longest line.
                val word = edges.first { it.first.startsWith("m2 ") }
                assertTrue("one word's bubble is its word, its time and its padding (${word.third - word.second})", word.third - word.second < 120f)
                val wrapped = edges.first { it.first.startsWith("m5 ") }
                assertTrue("a wrapped message stops at its longest line, short of the widest (${wrapped.third - wrapped.second} of ${row - 48})", wrapped.third - wrapped.second < row - 48 - 2f)
                val list = edges.first { it.first.startsWith("m8 ") }
                assertTrue("a list is as wide as its longest item (${list.third - list.second})", list.third - list.second < 160f)
                // The time takes no room from the words: they stay on their two lines, and the time
                // stands after the second, which has room for it; right to left, English ends where the time goes, so it is under them.
                val bubble = inMessage("m5", MessageTags.USER_BUBBLE).bounds
                assertDp("the wrapped message keeps its two lines, the time clear of them", if (mirrored) 75 else 59, bubble.height)
                if (!mirrored) {
                    // The hug: from the words' ink to the bubble's edges, over the two lines.
                    val shot = rule.onRoot().captureToImage().asAndroidBitmap()
                    val d = rule.density.density
                    val fill = shot.getPixel(((bubble.left.value + 4) * d).toInt(), ((bubble.top.value + bubble.height.value / 2) * d).toInt())
                    var first = Int.MAX_VALUE
                    var last = 0
                    for (y in ((bubble.top.value + 6) * d).toInt() until ((bubble.top.value + 54) * d).toInt()) {
                        for (x in ((bubble.left.value + 8) * d).toInt() until ((bubble.right.value - 8) * d).toInt()) {
                            if (shot.getPixel(x, y) != fill) { first = minOf(first, x); last = maxOf(last, x) }
                        }
                    }
                    val start = first / d - bubble.left.value
                    val end = bubble.right.value - (last + 1) / d
                    log?.appendText("  m5 hug: the words' ink starts %.2f dp in and ends %.2f dp short of the bubble's end (padding 11)\n".format(start, end))
                    assertEquals("$title: the words start on the padding", 11f, start, 1.5f)
                    assertEquals("$title: the bubble ends its padding past the longest line", 11f, end, 1.5f)
                }
            }
        }
    }

    /** Whether the bubble's own colour is 3 in from each of its corners: there under a 6 corner, not under a 16 one. */
    private fun tight(id: String, tag: String = MessageTags.USER_BUBBLE): List<Boolean> {
        val shot = rule.onRoot().captureToImage().asAndroidBitmap()
        val density = rule.density.density
        val b = inMessage(id, tag).bounds
        fun at(x: Float, y: Float) = shot.getPixel((x * density).toInt(), (y * density).toInt())
        val fill = at(b.left.value + b.width.value / 2, b.top.value + 2)
        return listOf(
            at(b.left.value + 3, b.top.value + 3), at(b.right.value - 3, b.top.value + 3),
            at(b.right.value - 3, b.bottom.value - 3), at(b.left.value + 3, b.bottom.value - 3),
        ).map { it == fill }
    }

    @Test
    fun aRunsBubblesTightenTheirCornersOnTheirAuthorsSideOnly() {
        // The reader's three, Linus's two, then Margaret, the reader, Margaret.
        showChannel(MessagingFixtures.bubbles.let { it.copy(messages = it.messages.drop(3)) })
        // Top start, top end, bottom end, bottom start.
        assertEquals("the reader's first: its bottom end alone", listOf(false, false, true, false), tight("m4"))
        assertEquals("the reader's middle: both its end corners", listOf(false, true, true, false), tight("m5"))
        assertEquals("the reader's last: its top end alone", listOf(false, true, false, false), tight("m6"))
        assertEquals("another's first: its bottom start alone", listOf(false, false, false, true), tight("m7"))
        assertEquals("another's last: its top start alone", listOf(true, false, false, false), tight("m8"))
        assertEquals("alone: 16 all round", listOf(false, false, false, false), tight("m9"))
        assertEquals("the reader's own, alone", listOf(false, false, false, false), tight("m10"))
        // A long message wraps 36 short of the far side, its time clear of its words.
        val long = inMessage("m5", MessageTags.USER_BUBBLE).bounds
        val row = rule.node(ConversationScreenTags.SCREEN).bounds.width
        assertTrue("36 short of the far side (${long.width})", long.width <= row - 48.dp + 1.dp && long.width > row * 0.6f)
        // Every gap is a row's own top: 2 inside a run, 8 between runs, whoever wrote them.
        assertDp("2 inside the reader's run", 2, inMessage("m5", MessageTags.USER_BUBBLE).bounds.top - inMessage("m4", MessageTags.USER_BUBBLE).bounds.bottom)
        assertDp("2 inside the reader's run", 2, inMessage("m6", MessageTags.USER_BUBBLE).bounds.top - inMessage("m5", MessageTags.USER_BUBBLE).bounds.bottom)
        assertDp("8 between the reader's run and another's", 8, inMessage("m7", MessageTags.USER_BUBBLE).bounds.top - inMessage("m6", MessageTags.USER_BUBBLE).bounds.bottom)
    }

    @Test
    fun aDaysPillStandsOverItsMessagesAndTheUnreadPillHasNoLine() {
        val items = channelRows(MessagingFixtures.bubbles, MessagingFixtures.ME, { it }).rows.asReversed()
        assertEquals("two days, two pills", 2, items.count { it is ConversationRow.Day })
        val second = items.indexOfLast { it is ConversationRow.Day }
        assertEquals("the reader's run starts again under the new day", "m4", (items[second + 1] as ConversationRow.User).messageId)
        assertEquals(true, (items[second + 1] as ConversationRow.User).person?.startsGroup)
        showChannel(MessagingFixtures.bubbles)
        rule.onNodeWithText("Today", useUnmergedTree = true).assertExists()
        // Its row is 48: 16 over the pill, the pill's 24, 8 under; with the run's own 8 that is 16 around it.
        rule.node(ChannelTags.TRANSCRIPT).performTouchInput { swipeDown(startY = centerY, endY = centerY + 200.dp.toPx()) }
        rule.waitForIdle()
        val pill = rule.onNode(hasTestTag(com.slopus.happy.ui.conversation.SeparatorTags.DAY_PILL) and hasAnyDescendant(hasText("Today")), useUnmergedTree = true).bounds
        assertDp("the pill is 24 high", 24, pill.height)
        assertDp("16 under the pill", 16, inMessage("m4", MessageTags.USER_BUBBLE).bounds.top - pill.bottom)
        assertDp("16 over the pill", 16, pill.top - inMessage("m3", MessageTags.USER_BUBBLE).bounds.bottom)
        val screen = rule.node(ConversationScreenTags.SCREEN).bounds
        assertTrue("centred", ((pill.left - screen.left) - (screen.right - pill.right)).value.let { it > -1.5f && it < 1.5f })
    }

    @Test
    fun aDaysPillSaysTodayYesterdayTheWeekdayOrTheDate() {
        val labels = com.slopus.happy.ui.conversation.DayLabels
        val today = java.time.LocalDate.of(2026, 12, 7)
        fun say(day: java.time.LocalDate) = labels.label(day, today, java.util.Locale.US, "Today", "Yesterday")
        assertEquals("Today", say(today))
        assertEquals("Yesterday", say(today.minusDays(1)))
        assertEquals("Thursday", say(today.minusDays(4)))
        assertEquals("November 30", say(today.minusDays(7)))
        assertEquals("December 3, 2025", say(java.time.LocalDate.of(2025, 12, 3)))
        assertEquals(com.slopus.happy.ui.conversation.SeparatorSpec.unreadLight, com.slopus.happy.ui.conversation.SeparatorSpec.unread(false))
    }

    @Test
    fun theUnreadPillIsAPillAndTheDayAtTheTopSticksUnderTheBar() {
        showChannel()
        val pill = rule.node(com.slopus.happy.ui.conversation.SeparatorTags.UNREAD_PILL).bounds
        assertDp("the unread pill is 24 high", 24, pill.height)
        assertTrue("a pill, not a line across the page", pill.width < 200.dp)
        assertDp("16 under it", 16, inMessage("m6", MessageTags.USER_BUBBLE).bounds.top - pill.bottom)
        assertDp("16 over it", 16, pill.top - inMessage("m5", MessageTags.USER_BUBBLE).bounds.bottom)
        // Everything fits under the bar: the day's pill is in the list, and nothing sticks over it.
        rule.onAllNodesWithTag(com.slopus.happy.ui.conversation.SeparatorTags.STICKY, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun theDayAtTheTopSticksEightUnderTheBarAndTheNextDayPushesItOut() {
        val tags = com.slopus.happy.ui.conversation.SeparatorTags
        val long = MessagingFixtures.bubbles.let { view -> view.copy(messages = view.messages + (20L..40L).map { MessagingFixtures.messages[0].copy(id = "x$it", seq = it, text = "Line $it", createdAt = MessagingFixtures.NOW - 1000 + it) }) }
        val list = androidx.compose.foundation.lazy.LazyListState()
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalNow provides { MessagingFixtures.NOW }) {
                ChannelScreen(long, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), listState = list)
            }
        }
        rule.waitForIdle()
        fun sticky() = rule.onAllNodesWithTag(tags.STICKY, useUnmergedTree = true).fetchSemanticsNodes().singleOrNull()
        fun says(word: String) = rule.onAllNodes(hasTestTag(tags.STICKY) and hasAnyDescendant(hasText(word)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        // Deep in today's messages: "Today" holds 8 under the bar's foot.
        val rest = rule.node(tags.STICKY).bounds
        assertTrue(says("Today"))
        val bar = rule.node(ConversationScreenTags.BAR).bounds
        assertTrue("8 under the bar's foot (${rest.top} under ${bar.bottom})", rest.top >= bar.bottom - 24.dp && rest.top <= bar.bottom + 12.dp)
        assertDp("24 high", 24, rest.height)
        // At the top of the history every day's pill is in the list and none sticks over them.
        rule.runOnIdle { kotlinx.coroutines.runBlocking { list.scrollToItem(1000) } }
        rule.waitForIdle()
        assertNull(sticky())
        rule.onNodeWithText("Yesterday", useUnmergedTree = true).assertExists()
        // Scrolled back down: yesterday sticks at the same place, today's pill pushes it up and out, and today sticks there in its turn.
        val step = 6 * rule.density.density
        var pushed = false
        var after = false
        repeat(260) {
            rule.runOnIdle { list.dispatchRawDelta(-step) }
            rule.waitForIdle()
            val node = sticky() ?: return@repeat
            val top = node.boundsInRoot.top / rule.density.density
            assertTrue("never under its place ($top)", top <= rest.top.value + 0.5f)
            if (says("Yesterday") && top < rest.top.value - 1f) pushed = true
            if (says("Today")) {
                assertEquals("today's holds its place", rest.top.value, top, 0.5f)
                after = pushed
            }
        }
        assertTrue("today's pill pushed yesterday's out", pushed)
        assertTrue("and today's stuck after it", after)
    }

    @Test
    fun theNewestMessageRestsOnTheComposerFromTheFirstFrameAndTheComposerIsThereWhileMessagesLoad() {
        val state = mutableStateOf(MessagingFixtures.general.copy(messages = emptyList(), pending = emptyList(), loaded = false, dividerSeq = null))
        rule.setHappyContent { ChannelScreen(state.value, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }
        rule.node(ConversationScreenTags.LOADING).assertExists()
        val composer = rule.node(ConversationComposerTags.COMPOSER).bounds
        rule.runOnIdle { state.value = MessagingFixtures.general.copy(pending = emptyList(), dividerSeq = null) }
        rule.waitForIdle()
        assertEquals("the composer doesn't move when the messages come", composer, rule.node(ConversationComposerTags.COMPOSER).bounds)
        val newest = rule.node(ChannelTags.message("m7")).bounds
        val gap = composer.top - newest.bottom
        assertTrue("the newest message rests on the composer ($gap)", gap >= 0.dp && gap <= 24.dp)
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
                onSendAttached = { text, _, _ -> attached += text; true })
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

    @Test
    fun aServiceMessageIsALineOfItsOwnSaidItsOwnWay() {
        val people = MessagingFixtures.people
        val rows = channelRows(MessagingFixtures.humans, MessagingFixtures.ME, { people[it]?.name.orEmpty() }, knownName = { people[it]?.name }).rows.asReversed()
        // Joining and leaving are said with the person's name now; the rest keep the server's words.
        assertEquals(
            listOf(ServiceSaid.Joined("u-margaret", "Margaret Hamilton"), ServiceSaid.Left("u-linus", "Linus Torvalds"), null, null, null),
            rows.filterIsInstance<ConversationRow.Service>().map { it.said },
        )
        // Never part of a run: the person after one starts theirs, the person before ends theirs.
        val users = rows.filterIsInstance<ConversationRow.User>().filter { it.delivery == Delivery.Sent }.associateBy { it.messageId }
        assertTrue(users.getValue("m2").person!!.startsGroup)
        assertTrue(users.getValue("m3").person!!.endsGroup)
        assertTrue(users.getValue("m6").person!!.startsGroup)
        assertTrue(users.getValue("m9").person!!.startsGroup)

        showChannel(MessagingFixtures.humans)
        for (words in listOf(
            "Margaret Hamilton joined the server.", "Linus Torvalds left the server.", "The server moved to a new region.",
            "Ann Lee joined the server.", "Grace Hopper renamed the server to Acme.",
        )) rule.onNodeWithText(words, useUnmergedTree = true).assertExists()
        rule.onAllNodesWithTag(ConversationRowTags.SERVICE, useUnmergedTree = true).assertCountEquals(5)
        // No bubble, name or face; centred on the page.
        for (id in listOf("s1", "s4", "s5", "s7", "s8")) {
            inMessage(id, MessageTags.USER_BUBBLE).assertDoesNotExist()
            inMessage(id, MessageTags.USER_AUTHOR).assertDoesNotExist()
            inMessage(id, ChannelTags.FACE).assertDoesNotExist()
        }
        val screen = rule.node(ConversationScreenTags.SCREEN).bounds
        val line = rule.onNodeWithText("Linus Torvalds left the server.", useUnmergedTree = true).bounds
        assertTrue("centred", kotlin.math.abs(((line.left - screen.left) - (screen.right - line.right)).value) <= 1f)
        // An admin may delete one; nobody edits it.
        inMessage("s4", ConversationRowTags.SERVICE).performTouchInput { longClick() }
        rule.node(ChannelTags.MENU_DELETE).assertExists()
        rule.onAllNodesWithTag(ChannelTags.MENU_EDIT, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(ChannelTags.MENU_UNREAD, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun aMemberHoldingAServiceMessageCanOnlyCopyIt() {
        val view = MessagingFixtures.humans.copy(joined = MessagingFixtures.humans.joined!!.copy(membership = MessagingFixtures.humans.joined!!.membership.copy(role = com.slopus.happy.messaging.ChannelRole.Member)))
        showChannel(view)
        inMessage("s4", ConversationRowTags.SERVICE).performTouchInput { longClick() }
        rule.node(com.slopus.happy.ui.chat.CopyMenuTags.COPY).assertExists()
        rule.onAllNodesWithTag(ChannelTags.MENU_DELETE, useUnmergedTree = true).assertCountEquals(0)
    }

    /** The box of characters [range] in the text node [node], in the node's own pixels. */
    private fun glyphs(node: androidx.compose.ui.test.SemanticsNodeInteraction, range: IntRange): androidx.compose.ui.geometry.Rect {
        val layouts = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        node.fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action!!.invoke(layouts)
        return range.map { layouts.single().getBoundingBox(it) }.reduce { a, b -> androidx.compose.ui.geometry.Rect(minOf(a.left, b.left), minOf(a.top, b.top), maxOf(a.right, b.right), maxOf(a.bottom, b.bottom)) }
    }

    @Test
    fun aJoiningOrLeavingsNameOpensThePersonAndNothingElseOfTheLineDoes() {
        showChannel(MessagingFixtures.humans)
        for ((words, name, id) in listOf(
            Triple("Linus Torvalds left the server.", "Linus Torvalds", "u-linus"),
            Triple("Margaret Hamilton joined the server.", "Margaret Hamilton", "u-margaret"),
        )) {
            val line = rule.onNodeWithText(words, useUnmergedTree = true)
            val text = line.fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].single()
            // Only the name is a link, and it is the person's.
            val links = text.getLinkAnnotations(0, text.length)
            assertEquals(1, links.size)
            val at = words.indexOf(name)
            assertEquals(at, links.single().start)
            assertEquals(at + name.length, links.single().end)
            assertEquals(com.slopus.happy.ui.conversation.ServiceSpans.person(id), (links.single().item as androidx.compose.ui.text.LinkAnnotation.Clickable).tag)
            // The tap target is the name's glyphs: a tap at their middle opens them.
            val target = glyphs(line, at until at + name.length)
            assertTrue("the name's tap target has room", target.width > 0f && target.height > 0f)
            openedPeople.clear()
            line.performTouchInput { click(target.center) }
            assertEquals(listOf(id), openedPeople)
            // The rest of the line is plain words.
            val rest = glyphs(line, words.indexOf("server") until words.indexOf("server") + 6)
            line.performTouchInput { click(rest.center) }
            assertEquals(listOf(id), openedPeople)
        }
        // Said in the server's own words, nothing on the line is a link.
        for (words in listOf("Ann Lee joined the server.", "The server moved to a new region.")) {
            val text = rule.onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].single()
            assertEquals(0, text.getLinkAnnotations(0, text.length).size)
        }
    }

    @Test
    fun withNobodyToOpenTheNameIsPlain() {
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalNow provides { MessagingFixtures.NOW }) {
                ChannelScreen(MessagingFixtures.humans, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions())
            }
        }
        val text = rule.onNodeWithText("Linus Torvalds left the server.", useUnmergedTree = true).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].single()
        assertEquals(0, text.getLinkAnnotations(0, text.length).size)
    }

    /** Grace mentions Linus, alone in her bubble, then the reader answers: what a person's taps are judged on. */
    private val mentioning = MessagingFixtures.general.copy(
        messages = listOf(
            MessagingFixtures.line("c-general", 1, "u-grace", "@Linus Torvalds", 10).copy(mentions = listOf("u-linus")),
            MessagingFixtures.line("c-general", 2, MessagingFixtures.ME, "On it.", 5),
        ),
        pending = emptyList(), dividerSeq = null,
    )

    @Test
    fun anAuthorsNameFaceAndMentionsOpenThePerson() {
        showChannel(mentioning)
        openedPeople.clear()
        inMessage("m1", MessageTags.USER_AUTHOR).assertHasClickAction().performClick()
        assertEquals("the author's name opens them", listOf("u-grace"), openedPeople)
        openedPeople.clear()
        inMessage("m1", ChannelTags.FACE).performTouchInput { click(center) }
        assertEquals("their face opens them", listOf("u-grace"), openedPeople)
        openedPeople.clear()
        // The mention is the whole of its words: a tap in their middle is on it.
        inMessage("m1", com.slopus.happy.ui.conversation.ProseTags.TEXT).performTouchInput { click(center) }
        assertEquals("an @mention opens whom it names", listOf("u-linus"), openedPeople)
        // The mention is a person's link, still drawn as a mention, never an address to open.
        val text = inMessage("m1", com.slopus.happy.ui.conversation.ProseTags.TEXT).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].single()
        val link = text.getLinkAnnotations(0, text.length).single()
        assertEquals("@Linus Torvalds", text.substring(link.start, link.end))
        assertEquals("happy://users/u-linus", (link.item as androidx.compose.ui.text.LinkAnnotation.Url).url)
        // Taps beside them open nobody: the words of the reader's own message, and its bubble.
        openedPeople.clear()
        inMessage("m2", MessageTags.USER_BUBBLE).performTouchInput { click(center) }
        assertEquals(emptyList<String>(), openedPeople)
    }

    @Test
    fun withNobodyToOpenAuthorsAndMentionsAreOnlyWords() {
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalNow provides { MessagingFixtures.NOW }) {
                ChannelScreen(mentioning, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions())
            }
        }
        inMessage("m1", MessageTags.USER_AUTHOR).assert(androidx.compose.ui.test.SemanticsMatcher.keyNotDefined(androidx.compose.ui.semantics.SemanticsActions.OnClick))
        rule.onNode(hasTestTag(com.slopus.happy.ui.chat.PeerTags.FACE_SLOT) and hasAnyAncestor(hasTestTag(ChannelTags.message("m1"))), useUnmergedTree = true)
            .assert(androidx.compose.ui.test.SemanticsMatcher.keyNotDefined(androidx.compose.ui.semantics.SemanticsActions.OnClick))
        inMessage("m1", com.slopus.happy.ui.conversation.ProseTags.TEXT)
            .assert(androidx.compose.ui.test.SemanticsMatcher.keyNotDefined(androidx.compose.ui.semantics.SemanticsActions.CustomActions))
    }

    /** A channel's details offer its Edit: the server's `canEdit`, else a server owner's or its admin's; a DM has none. */
    @Test
    fun channelDetailsOfferEditGreyedForMembers() {
        var edits = 0
        val channel = MessagingFixtures.channel("c", "general")
        val shown = mutableStateOf(MessagingFixtures.joined(channel, admin = true))
        val owner = mutableStateOf(false)
        rule.setHappyContent {
            ChannelSettingsScreen(ChannelView(shown.value), MessagingFixtures.ME, MessagingFixtures.people, false, null, ChannelSettingsActions(), owner.value, onEdit = { edits++ })
        }
        rule.node(ChannelPagesTags.EDIT).assertIsEnabled().performClick()
        assertEquals(1, edits)
        shown.value = MessagingFixtures.joined(channel)
        rule.node(ChannelPagesTags.EDIT).assertIsNotEnabled()
        owner.value = true
        rule.node(ChannelPagesTags.EDIT).assertIsEnabled()
        shown.value = MessagingFixtures.joined(channel.copy(canEdit = false))
        rule.node(ChannelPagesTags.EDIT).assertIsNotEnabled()
    }

    /** A channel's tile offers the Edit its row does. */
    @Test
    fun aChannelTilesEditFollowsItsRow() {
        val edited = mutableListOf<String>()
        fun actions(owner: Boolean, icons: Boolean = true) =
            MessagingRowActions({}, {}, {}, {}, {}, {}, {}, { _, _ -> }, onEditIcon = if (icons) ({ id, name -> edited += "$id $name" }) else null, owner = owner)
        val row = com.slopus.happy.agent.AgentFeedRow.Channel("c", "general")
        assertEquals(null, actions(owner = true, icons = false).edit(row, "Edit"))
        assertEquals(false, actions(owner = false).edit(row, "Edit")!!.enabled)
        actions(owner = true).edit(row, "Edit")!!.also { assertEquals(true, it.enabled) }.run()
        assertEquals(listOf("c general"), edited)
    }
}
