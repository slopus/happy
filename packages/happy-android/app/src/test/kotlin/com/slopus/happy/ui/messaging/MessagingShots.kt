package com.slopus.happy.ui.messaging

import android.graphics.Bitmap
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.click
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.Wire
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.MessagingDraftFile
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeLayoutTest
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Happy Messaging's screens for review, written only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MessagingShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Acme", agent = true, active = true)))
    private val messaging = MessagingRowActions({}, {}, {}, {}, {}, {}, {}, { _, _ -> })

    private fun show(dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        // "Today" is the fixtures' own day.
        rule.setHappyContent(dark) {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalNow provides { MessagingFixtures.NOW }, content = content)
        }
    }

    private fun save(name: String) {
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "messaging-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val feed: AgentFeed get() {
        val bootstrap = JsonObject(
            Wire.bootstrap(bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))), tasks = listOf(Wire.task("t1", "Plan the launch", Wire.agent("at1"))), memberships = listOf(Wire.membership("t1", "1"))) +
                ("profile" to buildJsonObject { put("userId", MessagingFixtures.ME) }),
        )
        return AgentFeed.derive(AgentHomeLayoutTest.catalog(bootstrap), users = MessagingFixtures.people, messaging = MessagingFixtures.list)
    }

    private val home: @Composable () -> Unit = {
        AgentHomeScreen("Acme", feed, AgentLinkStatus.Connected, accounts, AgentHomeActions({}, {}, {}, {}, {}, {}, messaging = messaging))
    }

    @Test fun homeLight() { show(content = home); save("home-light") }
    @Test fun homeDark() { show(dark = true, content = home); save("home-dark") }

    @Test fun homeHold() {
        show(content = home)
        rule.node(com.slopus.happy.ui.connection.AgentHomeTags.row("channel-c-general")).performTouchInput { longClick() }
        save("home-menu")
    }

    /** A channel the person may change: one Edit name and icon…, opening the picker. */
    @Test fun homeHoldEditIcon() {
        val edits = mutableListOf<String>()
        val editable = MessagingRowActions({}, {}, {}, {}, {}, {}, {}, { _, _ -> }, onEditIcon = { id, _ -> edits += id }, owner = true)
        show { AgentHomeScreen("Acme", feed, AgentLinkStatus.Connected, accounts, AgentHomeActions({}, {}, {}, {}, {}, {}, messaging = editable)) }
        rule.node(com.slopus.happy.ui.connection.AgentHomeTags.row("channel-c-general")).performTouchInput { longClick() }
        save("home-menu-edit-icon")
        rule.node(MessagingTags.ICON_EDIT).performClick()
        org.junit.Assert.assertEquals(listOf("c-general"), edits)
    }

    /** A bot's hold, as home builds it: Share, then the one Edit name and icon…, and no asks of the Chief of Staff. */
    @Test fun botHold() {
        show {
            val share = androidx.compose.ui.res.stringResource(com.slopus.happy.R.string.share_sheet_share)
            val edit = androidx.compose.ui.res.stringResource(com.slopus.happy.R.string.entity_icon_edit)
            AgentHomeScreen("Acme", feed, AgentLinkStatus.Connected, accounts, AgentHomeActions({}, {}, {}, {}, {}, {}, messaging = messaging,
                holdActions = { row -> if (row.kind == com.slopus.happy.agent.ConversationKind.Bot) listOf(
                    com.slopus.happy.ui.connection.HoldAction(share, com.slopus.happy.ui.components.Ionicon.Share) {},
                    com.slopus.happy.ui.connection.HoldAction(edit, com.slopus.happy.ui.components.Ionicon.CreateOutline) {},
                ) else emptyList() }),
                preview = { androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.fillMaxSize()) })
        }
        rule.node(com.slopus.happy.ui.connection.AgentHomeTags.row("agent-ab1")).performTouchInput { longClick() }
        rule.mainClock.advanceTimeBy(1_000)
        save("bot-menu")
    }

    private val channel: @Composable () -> Unit = { ChannelScreen(MessagingFixtures.general, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }

    @Test fun channelLight() { show(content = channel); save("channel-light") }
    @Test fun channelDark() { show(dark = true, content = channel); save("channel-dark") }

    @Test fun channelService() {
        show { ChannelScreen(MessagingFixtures.humans, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onOpenPerson = {})) }
        save("channel-service")
    }

    @Test fun channelServiceDark() {
        show(dark = true) { ChannelScreen(MessagingFixtures.humans, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onOpenPerson = {})) }
        save("channel-service-dark")
    }

    @Test fun channelAttachments() {
        val photo = MessagingFile("sha256:abc", "Sketch.jpg", "image/jpeg", 34_000, MessagingFileKind.Photo, width = 700, height = 520)
        val video = MessagingFile("sha256:def", "Walkthrough.mp4", "video/mp4", 3_200_000, MessagingFileKind.Video, width = 640, height = 360, durationMs = 29_000)
        val doc = MessagingFile("sha256:ghi", "Release notes.pdf", "application/pdf", 104_000, MessagingFileKind.Document, pages = 8)
        val view = MessagingFixtures.general.let { original ->
            original.copy(messages = listOf(original.messages.last().copy(text = "Here are the release files.", attachments = listOf(photo, photo.copy(name = "Board.jpg"), video, doc))), pending = emptyList(), dividerSeq = null)
        }
        show {
            ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(),
                draftFiles = listOf(MessagingDraftFile("draft", "Review notes.pdf", fraction = .48f)), onAddAttachments = {})
        }
        save("channel-attachments")
    }

    @Test fun channelMentionPicker() {
        show(content = channel)
        rule.node(ChannelTags.FIELD).performTextInput("Thanks @")
        save("channel-mentions")
    }

    private val spaceId = "launchboard0000000000001"

    /**
     * What `@` offers as the app derives it ([com.slopus.happy.autocomplete.MentionPlaces.of]) from a
     * loaded connection: its catalog and home's rows (a bot, tasks in the person's list, a project chat,
     * a vault), the artifact catalog, the joined Spaces and the channels.
     */
    private val places: com.slopus.happy.autocomplete.MentionPlaces get() {
        val w = com.slopus.happy.agent.Wire
        val bootstrap = JsonObject(
            w.bootstrap(
                bots = listOf(w.bot("b1", "Launch bot", w.agent("ab1")), w.bot("b2", "Release bot", w.agent("ab2"), orderKey = "2")),
                tasks = listOf(w.task("t1", "Plan the launch", w.agent("at1")), w.task("t2", "Landing copy", w.agent("at2")), w.task("t3", "Fix the flaky test", w.agent("at3"))),
                memberships = listOf(w.membership("t1", "1"), w.membership("t2", "2"), w.membership("t3", "3")),
                projects = listOf(w.project("p1", "Website", listOf(w.agent("ap1", workspaceId = "p1", title = "Launch page layout")))),
                surfaces = listOf(w.surface("s1", "Launch files", "vault", members = mapOf(MessagingFixtures.ME to "1"))),
            ) + ("profile" to buildJsonObject { put("userId", MessagingFixtures.ME) }),
        )
        val catalog = AgentHomeLayoutTest.catalog(bootstrap)
        val feed = AgentFeed.derive(catalog, users = MessagingFixtures.people, messaging = MessagingFixtures.list)
        fun artifact(id: String, title: String, type: String) = com.slopus.happy.artifacts.ArtifactSummary(id, type, title, 1, null, createdAt = 1, updatedAt = 1)
        return com.slopus.happy.autocomplete.MentionPlaces.of(
            catalog, feed,
            artifacts = listOf(artifact("a1", "Launch notes", "markdown"), artifact("a2", "Launch hero", "image"), artifact("a3", "Q3 roadmap", "html")),
            spaces = listOf(com.slopus.happy.spaces.Space(spaceId, "html", "Launch board", MessagingFixtures.ME, "01", 1, null)),
        ).copy(
            channels = listOf(
                com.slopus.happy.autocomplete.MentionChannel("c-general", "general"),
                com.slopus.happy.autocomplete.MentionChannel("c-ops", "ops", private = true),
                com.slopus.happy.autocomplete.MentionChannel("c-design", "design", joined = false),
            ),
            computers = listOf(
                com.slopus.happy.autocomplete.MentionComputer("m1", "launch-mac-mini", "macos", com.slopus.happy.agent.ComputeStatus.Online),
                com.slopus.happy.autocomplete.MentionComputer("m2", "launch-builder", "linux", com.slopus.happy.agent.ComputeStatus.Offline),
            ),
            repositories = listOf(
                com.slopus.happy.autocomplete.MentionRepository("r1", "launch-site", "github.com/acme/launch-site"),
                com.slopus.happy.autocomplete.MentionRepository("r2", "launch-infrastructure", "gitlab.acme-engineering.com/platform/launch-infrastructure"),
            ),
        )
    }

    /** The places load after the composer opens, as on a cold start: the list shows them as they come. */
    private val loading = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.autocomplete.MentionPlaces.Empty)

    private fun withPlaces(content: @Composable () -> Unit): @Composable () -> Unit = {
        androidx.compose.runtime.CompositionLocalProvider(
            com.slopus.happy.ui.autocomplete.LocalMentionPlaces provides com.slopus.happy.autocomplete.MentionSource(loading) { loading.value.channels },
            content = content,
        )
    }

    /** Types [words] with nothing loaded yet, then the places arrive. */
    private fun typeThenLoad(words: String) {
        rule.node(ChannelTags.FIELD).performTextInput(words)
        rule.waitForIdle()
        loading.value = places
    }

    /** The team with someone outside the channel: `@` offers them after its members. */
    private val team = MessagingFixtures.people + ("u-kj" to com.slopus.happy.agent.TeamUser("u-kj", "Katherine Johnson", role = "Orbits"))

    @Test fun channelPlacesPicker() {
        show(content = withPlaces { ChannelScreen(MessagingFixtures.general, MessagingFixtures.ME, team, ChannelScreenActions()) })
        typeThenLoad("Thanks @launch")
        save("channel-places")
        rule.node(com.slopus.happy.ui.autocomplete.AutocompleteTags.LIST).performScrollToIndex(6)
        save("channel-places-end")
    }

    /** Computers and repositories, the last two groups: in the list, as a chip in the draft, and in messages with a card. */
    @Test fun channelComputePicker() {
        val references = ChannelReferences(com.slopus.happy.references.References(cloud = true, computers = mapOf("m1" to "launch-mac-mini"), repositories = mapOf("r1" to "launch-site"))) { _: com.slopus.happy.agent.HappyUrl -> true }
        val words = "[x](happy://computers/m1) builds [y](happy://repositories/r1), not [z](happy://computers/gone) or [w](happy://repositories/gone)."
        val view = MessagingFixtures.general.let { original ->
            val theirs = original.messages.last()
            original.copy(
                messages = listOf(theirs.copy(text = words, mentions = emptyList()), theirs.copy(id = "own", seq = theirs.seq + 1, authorUserId = MessagingFixtures.ME, text = "Mine: $words", mentions = emptyList(), createdAt = theirs.createdAt + 60_000)),
                pending = emptyList(), dividerSeq = null,
            )
        }
        show(content = withPlaces {
            androidx.compose.runtime.CompositionLocalProvider(
                com.slopus.happy.ui.shares.LocalHeldPreviews provides (com.slopus.happy.ui.shares.LinkPreviews.Held(references.references, cloud = true) to { _: com.slopus.happy.agent.HappyUrl -> true }),
            ) { ChannelScreen(view, MessagingFixtures.ME, team, ChannelScreenActions(), references = references) }
        })
        save("compute-messages")
        typeThenLoad("Build on @launch-")
        rule.waitForIdle()
        save("compute-at")
        rule.onAllNodesWithTag(com.slopus.happy.ui.autocomplete.AutocompleteTags.ROW, useUnmergedTree = true)[0].performClick()
        rule.node(ChannelTags.FIELD).performTextInput("from @launch-site")
        rule.waitForIdle()
        rule.onAllNodesWithTag(com.slopus.happy.ui.autocomplete.AutocompleteTags.ROW, useUnmergedTree = true)[0].performClick()
        save("compute-chip")
    }

    @Test fun channelAtPicker() {
        show(content = withPlaces { ChannelScreen(MessagingFixtures.general, MessagingFixtures.ME, team, ChannelScreenActions()) })
        typeThenLoad("Thanks @")
        save("channel-at")
    }

    @Test fun channelChannelPicker() {
        show(content = withPlaces(channel))
        typeThenLoad("See #")
        save("channel-hash")
    }

    /** A reference to each kind the picker writes, live, and one the reader can't open. */
    private val chipWords = "[Plan the launch](happy://agents/at1), [Launch bot](happy://agents/ab1), [Launch page layout](happy://agents/ap1), " +
        "[Standup robot](happy://agents/aa1), [Launch notes](happy://artifacts/a1), [board](happy://spaces/$spaceId), [Launch files](happy://surfaces/s1), " +
        "[ops](happy://channels/c-ops) and [Katherine Johnson](happy://users/u-kj); [old-room](happy://channels/c-gone) is gone."

    private val chipReferences = com.slopus.happy.references.References(
        agents = listOf("at1" to "Plan the launch", "ab1" to "Launch bot", "ap1" to "Launch page layout", "aa1" to "Standup robot")
            .associate { (id, name) -> id to com.slopus.happy.references.References.Entity(name, id) },
        artifacts = mapOf("a1" to com.slopus.happy.references.References.Artifact.Active("Launch notes", "markdown", 1)),
        channels = mapOf("c-ops" to "ops"),
        spaces = mapOf(spaceId to "Launch board"),
        surfaces = mapOf("s1" to "Launch files"),
        users = team.mapValues { it.value.name },
    )

    private fun chipView(): com.slopus.happy.messaging.ChannelView = MessagingFixtures.general.let { original ->
        val theirs = original.messages.last()
        original.copy(
            messages = original.messages.dropLast(1) + theirs.copy(text = "Every kind: $chipWords", mentions = emptyList()) +
                theirs.copy(id = "own-chips", seq = theirs.seq + 1, authorUserId = MessagingFixtures.ME, text = "Mine too: $chipWords", mentions = emptyList(), createdAt = theirs.createdAt + 60_000),
            pending = emptyList(), dividerSeq = null,
        )
    }

    @Test fun channelChannelChip() {
        show(content = withPlaces {
            ChannelScreen(chipView(), MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), references = ChannelReferences(chipReferences) { _: com.slopus.happy.agent.HappyUrl -> true })
        })
        typeThenLoad("Read @notes")
        rule.waitForIdle()
        rule.onAllNodesWithTag(com.slopus.happy.ui.autocomplete.AutocompleteTags.ROW, useUnmergedTree = true)[0].performClick()
        save("channel-chip")
    }

    @Test fun channelChipsDark() {
        show(dark = true, content = withPlaces {
            ChannelScreen(chipView(), MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), references = ChannelReferences(chipReferences) { _: com.slopus.happy.agent.HappyUrl -> true })
        })
        save("channel-chip-dark")
    }

    @Test fun channelMedia() {
        val photo = MessagingFile("sha256:abc", "Sketch.jpg", "image/jpeg", 34_000, MessagingFileKind.Photo, width = 700, height = 520)
        val doc = MessagingFile("sha256:ghi", "Release notes.pdf", "application/pdf", 104_000, MessagingFileKind.Document, pages = 8)
        val view = MessagingFixtures.general.let { original ->
            val (grace, mine, margaret) = Triple(original.messages[0], original.messages[2], original.messages.last())
            original.copy(
                messages = listOf(
                    grace.copy(text = "", attachments = listOf(photo)),
                    mine.copy(text = "", attachments = listOf(photo.copy(digest = "sha256:own", width = 520, height = 700))),
                    margaret.copy(text = "", attachments = listOf(doc)),
                ),
                pending = emptyList(), dividerSeq = null,
            )
        }
        show { ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }
        save("channel-media")
    }

    @Test fun channelLoading() {
        show { ChannelScreen(MessagingFixtures.general.copy(messages = emptyList(), pending = emptyList(), loaded = false), MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }
        save("channel-loading")
    }

    @Test fun channelEmpty() {
        show { ChannelScreen(MessagingFixtures.general.copy(messages = emptyList(), pending = emptyList(), dividerSeq = null), MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }
        save("channel-empty")
    }

    @Test fun directDm() { show { ChannelScreen(MessagingFixtures.direct, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }; save("dm-direct") }

    @Test fun directDmDark() { show(dark = true) { ChannelScreen(MessagingFixtures.direct, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }; save("dm-direct-dark") }

    private fun screen(view: com.slopus.happy.messaging.ChannelView, media: Boolean = false): @Composable () -> Unit = {
        ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), media = if (media) MessagingFixtures.media(view) else null)
    }

    @Test fun bubblesLight() { show(content = screen(MessagingFixtures.bubbles)); save("bubbles-light") }
    @Test fun bubblesDark() { show(dark = true, content = screen(MessagingFixtures.bubbles)); save("bubbles-dark") }
    @Test fun bubblesDmLight() { show(content = screen(MessagingFixtures.directRuns)); save("bubbles-dm-light") }
    @Test fun bubblesDmDark() { show(dark = true, content = screen(MessagingFixtures.directRuns)); save("bubbles-dm-dark") }
    @Test fun bubblesPhotosLight() { show(content = screen(MessagingFixtures.photos, media = true)); settle(); save("bubbles-photos-light") }
    @Test fun bubblesPhotosDark() { show(dark = true, content = screen(MessagingFixtures.photos, media = true)); settle(); save("bubbles-photos-dark") }

    private fun edge(base: com.slopus.happy.messaging.ChannelView, attached: Boolean, rtl: Boolean = false): @Composable () -> Unit {
        val view = MessagingFixtures.ownEdge(base, attached)
        return {
            androidx.compose.runtime.CompositionLocalProvider(
                androidx.compose.ui.platform.LocalLayoutDirection provides if (rtl) androidx.compose.ui.unit.LayoutDirection.Rtl else androidx.compose.ui.unit.LayoutDirection.Ltr,
                content = screen(view, media = attached),
            )
        }
    }

    @Test fun ownEdgeChannel() { show(content = edge(MessagingFixtures.general, false)); save("own-edge-channel") }
    @Test fun ownEdgeChannelDark() { show(dark = true, content = edge(MessagingFixtures.general, false)); save("own-edge-channel-dark") }
    @Test fun ownEdgeChannelFiles() { show(content = edge(MessagingFixtures.general, true)); settle(); save("own-edge-channel-files") }
    @Test fun ownEdgeGroup() { show(content = edge(MessagingFixtures.groupDm, false)); save("own-edge-group") }
    @Test fun ownEdgeGroupFiles() { show(content = edge(MessagingFixtures.groupDm, true)); settle(); save("own-edge-group-files") }
    @Test fun ownEdgeDirect() { show(content = edge(MessagingFixtures.direct, false)); save("own-edge-dm") }
    @Test fun ownEdgeDirectFiles() { show(content = edge(MessagingFixtures.direct, true)); settle(); save("own-edge-dm-files") }
    @Test fun ownEdgeRtl() { show(content = edge(MessagingFixtures.general, false, rtl = true)); save("own-edge-rtl") }
    @Test fun ownEdgeRtlFiles() { show(content = edge(MessagingFixtures.general, true, rtl = true)); settle(); save("own-edge-rtl-files") }

    /** Lets what is read off the main thread (a tile's bytes, a decode) come in. */
    private fun settle() {
        repeat(60) {
            rule.waitForIdle()
            Thread.sleep(50)
            org.robolectric.shadows.ShadowLooper.idleMainLooper()
        }
    }

    /** A picture opened from a channel: the agent chat's own viewer, reading the channel's file. */
    @Test fun viewerFromChannel() {
        show(content = screen(MessagingFixtures.photos, media = true))
        settle()
        rule.onAllNodes(androidx.compose.ui.test.hasTestTag(com.slopus.happy.ui.conversation.ConversationMediaTags.TILE), useUnmergedTree = true)[0].performTouchInput { click() }
        settle()
        rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.IMAGE).assertExists()
        saveViewer("viewer-channel")
    }

    /** The same picture opened from an agent chat. */
    @Test fun viewerFromAgentChat() {
        val agent = com.slopus.happy.conversation.AgentInfo("a1", "w1", null, "general", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
        val data = android.util.Base64.encodeToString(MessagingFixtures.picture(800, 400), android.util.Base64.NO_WRAP)
        val rows = listOf<com.slopus.happy.conversation.ConversationRow>(
            com.slopus.happy.conversation.ConversationRow.User("u1:user", "u1", "", emptyList(), listOf(com.slopus.happy.conversation.Block.Image("image/png", data)), com.slopus.happy.conversation.Delivery.Sent, createdAt = MessagingFixtures.NOW),
        )
        show {
            com.slopus.happy.ui.conversation.ConversationScreen(
                com.slopus.happy.conversation.ConversationState(created = true, loaded = true, rows = rows, agent = agent),
                com.slopus.happy.ui.conversation.ConversationScreenActions(),
            )
        }
        settle()
        rule.onAllNodes(androidx.compose.ui.test.hasTestTag(com.slopus.happy.ui.conversation.ConversationMediaTags.TILE), useUnmergedTree = true)[0].performTouchInput { click() }
        settle()
        rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.IMAGE).assertExists()
        saveViewer("viewer-agent-chat")
    }

    private fun saveViewer(name: String) {
        val bitmap = rule.node(com.slopus.happy.ui.conversation.PictureViewerTags.VIEWER).captureToImage().asAndroidBitmap()
        File(dir, "messaging-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** The day at the top sticks under the bar once its own pill has scrolled away. */
    @Test fun stickyDay() {
        show(content = screen(MessagingFixtures.bubbles))
        rule.node(ChannelTags.TRANSCRIPT).performTouchInput { swipeDown(startY = centerY, endY = centerY + 120.dp.toPx()) }
        save("sticky-day")
    }

    /** The agent chat, for the channel's page to be held against. */
    /** The reader's own messages in an agent chat: plain, a link, code and a mention, one taken and waiting its turn, one on its way. */
    private val agentChatScreen: @Composable () -> Unit = {
        val agent = com.slopus.happy.conversation.AgentInfo("a1", "w1", null, "general", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
        fun mine(id: String, text: String, delivery: com.slopus.happy.conversation.Delivery = com.slopus.happy.conversation.Delivery.Sent) =
            com.slopus.happy.conversation.ConversationRow.User("$id:user", id, text, com.slopus.happy.chat.markdown.parseMarkdown(text), emptyList(), delivery, createdAt = MessagingFixtures.NOW)
        fun answer(id: String, text: String) = com.slopus.happy.conversation.ConversationRow.Text(id, text, com.slopus.happy.chat.markdown.parseMarkdown(text))
        val rows = listOf(
            mine("u1", "Great, I'll write the notes."),
            answer("a1", "The release branch is cut and the tests are green on CI."),
            mine("u2", "See https://example.com/notes and run `./gradlew test`, **then** ping @Grace Hopper."),
            mine("u3", "Can someone look at the flaky upload test?"),
            mine("u4", "Queued behind the run.", com.slopus.happy.conversation.Delivery.Pending),
            mine("u5", "On it!", com.slopus.happy.conversation.Delivery.Sending),
        ).asReversed()
        com.slopus.happy.ui.conversation.ConversationScreen(
            com.slopus.happy.conversation.ConversationState(created = true, loaded = true, rows = rows, agent = agent),
            com.slopus.happy.ui.conversation.ConversationScreenActions(),
        )
    }

    @Test fun agentChat() { show(content = agentChatScreen); save("agent-chat") }
    @Test fun agentChatDark() { show(dark = true, content = agentChatScreen); save("agent-chat-dark") }

    /** Seven people whose IDs take the seven name colours, in the palette's order. */
    private val sevenAuthors: @Composable () -> Unit = {
        val ids = (0 until 7).map { index -> (1..200).map { "u-author-$it" }.first { com.slopus.happy.ui.chat.PersonColors.index(it) == index } }
        val names = listOf("Grace Hopper", "Linus Torvalds", "Margaret Hamilton", "Alan Turing", "Barbara Liskov", "Donald Knuth", "Katherine Johnson")
        val people = MessagingFixtures.people + ids.mapIndexed { i, id -> id to com.slopus.happy.agent.TeamUser(id, names[i]) }
        val base = MessagingFixtures.general
        val view = base.copy(
            messages = ids.mapIndexed { i, id -> base.messages.first().copy(id = "m${i + 1}", seq = i + 1L, authorUserId = id, text = "Colour ${i + 1} of 7", createdAt = MessagingFixtures.NOW - (60 - i * 7) * 60_000L) },
            pending = emptyList(), dividerSeq = null,
            members = people.keys.map { ChannelMember(it, ChannelRole.Member, MessagingFixtures.NOW) },
        )
        ChannelScreen(view, MessagingFixtures.ME, people, ChannelScreenActions())
    }

    @Test fun sevenAuthorsLight() { show(content = sevenAuthors); save("authors-light") }
    @Test fun sevenAuthorsDark() { show(dark = true, content = sevenAuthors); save("authors-dark") }

    @Test fun groupDm() { show { ChannelScreen(MessagingFixtures.groupDm, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }; save("dm") }

    @Test fun create() {
        show { CreateChannelScreen(MessagingFixtures.people.values.filter { it.id != MessagingFixtures.ME }, busy = false, notice = null, onNoticeClosed = {}, onCreate = { _, _, _, _ -> }, onBack = {}) }
        rule.node(ChannelPagesTags.NAME).performTextInput("Plan Budget")
        save("create")
    }

    @Test fun newDm() {
        show { PeoplePickerScreen("New message", MessagingFixtures.people.values.filter { it.id != MessagingFixtures.ME }, initial = listOf("u-grace"), max = MAX_DM_OTHERS, action = "Start", onDone = {}, onBack = {}) }
        save("new-dm")
    }

    @Test fun browse() {
        show {
            BrowseChannelsScreen(
                BrowseState.Loaded(listOf(MessagingFixtures.channel("c-ops", "ops", "On-call and incidents", members = 12), MessagingFixtures.channel("c-books", "books", members = 3))),
                joining = null, notice = null, onNoticeClosed = {}, onJoin = {}, onRetry = {}, onBack = {},
            )
        }
        save("browse")
    }

    @Test fun settingsAdmin() {
        val view = MessagingFixtures.general.copy(joined = MessagingFixtures.general.joined!!.let { it.copy(membership = it.membership.copy(role = ChannelRole.Admin)) })
        show { ChannelSettingsScreen(view, MessagingFixtures.ME, MessagingFixtures.people, busy = false, notice = null, actions = ChannelSettingsActions()) }
        save("settings-admin")
    }

    @Test fun settingsMember() {
        val view = MessagingFixtures.general.copy(
            joined = MessagingFixtures.general.joined!!.let { it.copy(membership = it.membership.copy(role = ChannelRole.Member)) },
            members = MessagingFixtures.general.members.map { ChannelMember(it.userId, if (it.userId == "u-grace") ChannelRole.Admin else ChannelRole.Member) },
        )
        show { ChannelSettingsScreen(view, MessagingFixtures.ME, MessagingFixtures.people, busy = false, notice = null, actions = ChannelSettingsActions()) }
        save("settings-member")
    }
}
