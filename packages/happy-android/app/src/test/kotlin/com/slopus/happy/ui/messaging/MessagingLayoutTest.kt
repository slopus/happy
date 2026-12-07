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

    private var details = 0

    private fun showChannel(view: com.slopus.happy.messaging.ChannelView = MessagingFixtures.general) = rule.setHappyContent {
        ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onDetails = { details++ }, onSend = { text, mentions -> sent += text to mentions }), onAddAttachments = {})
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
        assertEquals(Delivery.Sending, (items.last() as ConversationRow.User).delivery)
        showChannel()
        rule.node(ChannelTags.DIVIDER).assertExists()
        rule.onNodeWithText("New messages", useUnmergedTree = true).assertExists()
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
        assertEquals("the action's box is compose's", rule.node(ConversationScreenTags.COMPOSE).bounds, channelAction)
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
        assertDp("the name's top is 8 under the bubble's", 8, name.top - bubble.top)
        assertDp("the name is 12 in, on the words' edge", 12, name.left - bubble.left)
        assertDp("the bubble starts after the face's room: 16, 28 and 8", 52, bubble.left)
        rule.onNode(hasTestTag(ChannelTags.FACE) and hasAnyAncestor(hasTestTag(ChannelTags.message("m1"))), useUnmergedTree = true).assertDoesNotExist()
        // The last of the run: no name, the face 16 in and foot to foot with the bubble.
        inMessage("m2", MessageTags.USER_AUTHOR).assertDoesNotExist()
        val last = inMessage("m2", MessageTags.USER_BUBBLE).bounds
        val face = inMessage("m2", ChannelTags.FACE).bounds
        assertDp("the face is 16 in", 16, face.left)
        assertDp("the face is 28", 28, face.width)
        assertEquals("the face's foot is the bubble's", last.bottom, face.bottom)
        assertDp("every bubble of the run starts on the same edge", 52, last.left)
        assertDp("3 between a run's bubbles", 3, last.top - bubble.bottom)
        // Runs are 12 apart; the reader's own have no name and no face, and end at the far edge.
        val mine = inMessage("m3", MessageTags.USER_BUBBLE).bounds
        assertDp("12 between runs", 12, mine.top - last.bottom)
        inMessage("m3", MessageTags.USER_AUTHOR).assertDoesNotExist()
        inMessage("m3", ChannelTags.FACE).assertDoesNotExist()
        // Every bubble says its time; an edited one says so on the same line, a deleted one stays one line high.
        inMessage("m1", com.slopus.happy.ui.chat.DeliveryTags.TIME).assertExists()
        rule.onNode(hasText("(edited)", substring = true) and hasTestTag(com.slopus.happy.ui.chat.DeliveryTags.TIME) and hasAnyAncestor(hasTestTag(ChannelTags.message("m4"))), useUnmergedTree = true).assertExists()
        assertEquals("a deleted message's bubble is a one line bubble's", inMessage("m2", MessageTags.USER_BUBBLE).bounds.height, inMessage("m5", MessageTags.USER_BUBBLE).bounds.height)
        // One line: the time is on the words' line, so the bubble is no taller than its paragraph (4 + 8 + 25 + 10 + 4).
        assertDp("a one line bubble's height", 51, last.height)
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
    }

    @Test
    fun aDmWithOnePersonHasNoNamesAndNoFaces() {
        val rows = channelRows(MessagingFixtures.direct, MessagingFixtures.ME, { MessagingFixtures.people[it]?.name.orEmpty() }).rows
        assertTrue(rows.filterIsInstance<ConversationRow.User>().none { it.person!!.named })
        showChannel(MessagingFixtures.direct)
        rule.onAllNodesWithTag(MessageTags.USER_AUTHOR, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(ChannelTags.FACE, useUnmergedTree = true).assertCountEquals(0)
        assertDp("their bubble starts on the page's edge, with no room for a face", 16, inMessage("m1", MessageTags.USER_BUBBLE).bounds.left)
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
