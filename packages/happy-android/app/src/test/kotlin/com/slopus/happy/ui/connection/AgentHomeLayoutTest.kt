package com.slopus.happy.ui.connection

import com.slopus.happy.ui.settings.SettingsTags
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.sp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.ui.components.avatar.AvatarPlaceholder
import com.slopus.happy.ui.components.avatar.PlaceholderIndexKey
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.WireDesktopBootstrap
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.tablet.MainPanel
import com.slopus.happy.ui.tablet.MainPanelTags
import androidx.compose.runtime.remember
import androidx.navigation.compose.rememberNavController
import com.slopus.happy.ui.home.FlatRowSpec
import com.slopus.happy.ui.home.CardSwipeSpec
import com.slopus.happy.ui.home.FlatRowTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import com.slopus.happy.agent.SurfaceType
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/** An agent connection's home: strict rows, subtasks, live updates, search over home. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentHomeLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val opened = mutableListOf<String>()
    private var composed = 0
    private var composedWithPicture = 0
    private var settings = 0
    private val settingsRows = mutableListOf<AgentSettingsRow>()
    private var artifacts = 0
    private val surfaces = mutableListOf<AgentFeedRow.Surface>()
    private val actions = AgentHomeActions(
        onOpenConversation = { opened += it },
        onCompose = { composed++ },
        onComposeWithPicture = { composedWithPicture++ },
        onSettings = { settings++ },
        onSettingsRow = { settingsRows += it },
        onSwitchAccount = {},
        onAdd = {},
        onOpenArtifacts = { artifacts++ },
        onOpenSurface = { surfaces += it },
        onOpenArtifact = { openedArtifacts += it.id },
    )
    private val openedArtifacts = mutableListOf<String>()
    private val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Studio", agent = true, active = true)))

    companion object {
        const val NOW = 1_755_400_000_000L

        fun catalog(bootstrap: JsonObject) =
            AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))

        /** A fixture: a Surface (no row on home), a bot with a subtask, three tasks, and a project with a worktree. */
        val sample = Wire.bootstrap(
            surfaces = listOf(Wire.surface("s4", "Drive", "vault", mapOf(Wire.USER to "3"))),
            bots = listOf(
                Wire.bot("b1", "Happy", Wire.agent("ab1", updatedAt = NOW - 20 * 60_000, subtasks = listOf(Wire.agent("as1", title = "Review the PR", subtask = true, parent = "ab1", updatedAt = NOW - 5 * 60_000)))),
                Wire.bot("b2", "Research", Wire.agent("ab2", updatedAt = NOW - 3 * 3_600_000), orderKey = "2"),
            ),
            tasks = listOf(
                Wire.task("t1", "Fix login redirect", Wire.agent("at1", status = "running_tools", updatedAt = NOW - 60_000), canArchive = true),
                Wire.task("t2", "Write release notes", Wire.agent("at2", unread = true), canArchive = true),
                Wire.task("t3", "Plan the sprint", Wire.agent("at3", question = true), canArchive = true),
            ),
            memberships = listOf(Wire.membership("t1", "1"), Wire.membership("t2", "2"), Wire.membership("t3", "3")),
            projects = listOf(Wire.project("p1", "happy", listOf(Wire.agent("ap1", title = "Android home feed", updatedAt = NOW - 2 * 86_400_000)))),
            workspaces = listOf(Wire.workspace("w1", "p1", "fix-scroll", listOf(Wire.agent("aw1", title = "Scroll jumps", updatedAt = NOW - 9 * 86_400_000)))),
        )

        fun big(count: Int) = Wire.bootstrap(
            tasks = (0 until count).map { Wire.task("t$it", "Task number $it", Wire.agent("at$it")) },
            memberships = (0 until count).map { Wire.membership("t$it", "%04d".format(it)) },
        )
    }

    private fun feed(bootstrap: JsonObject = sample) = AgentFeed.derive(catalog(bootstrap))

    @Test
    fun countsStandBeforeTheStatusAndDoNotChangeRowHeight() {
        val changes = com.slopus.happy.agent.WorkspaceLineChanges("ready", 12345, 1234, false, 1.0)
        show(AgentFeed.derive(catalog(sample), git = mapOf("wat2" to changes)))
        val rowTag = AgentHomeTags.row("agent-at2")
        val counts = rule.onNode(hasTestTag(AgentHomeTags.ROW_CHANGES) and hasAnyAncestor(hasTestTag(rowTag)), useUnmergedTree = true).bounds
        val title = rule.onNode(hasTestTag(AgentHomeTags.ROW_TITLE) and hasAnyAncestor(hasTestTag(rowTag)), useUnmergedTree = true).bounds
        val dot = rule.onNode(hasTestTag(AgentHomeTags.ROW_DOT) and hasAnyAncestor(hasTestTag(rowTag)), useUnmergedTree = true).bounds
        val slot = rule.onNode(hasTestTag(AgentHomeTags.ROW_STATUS) and hasAnyAncestor(hasTestTag(rowTag)), useUnmergedTree = true).bounds
        assertTrue(title.right <= counts.left)
        assertDp("counts to the status slot", AgentHomeSpec.statusGap, slot.left - counts.right)
        assertDp("the slot's width", AgentHomeSpec.statusSlot, slot.width)
        assertDp("the dot centred across", (slot.left + slot.right) / 2, (dot.left + dot.right) / 2)
        assertDp("the dot centred down", (slot.top + slot.bottom) / 2, (dot.top + dot.bottom) / 2)
        assertDp("unchanged row", 48, rule.node(rowTag).bounds.height)
        rule.onNodeWithContentDescription("≈ +12345 −1234", useUnmergedTree = true).assertExists()
    }

    @Test
    fun xHeightCountsShareTheActivityEdgeWithoutAnApproximationMark() {
        val changes = com.slopus.happy.agent.WorkspaceLineChanges("ready", 12345, 1234, false, 1.0)
        show(AgentFeed.derive(catalog(sample), git = mapOf("wat1" to changes)))
        val counts = rule.onNode(hasTestTag(AgentHomeTags.ROW_CHANGES), useUnmergedTree = true).bounds
        val slot = rule.onNode(hasTestTag(AgentHomeTags.ROW_STATUS) and hasAnyAncestor(hasTestTag(AgentHomeTags.row("agent-at2"))), useUnmergedTree = true).bounds
        assertDp("counts and the status slot share the right edge", slot.right, counts.right)
        assertDp("stable line height", AgentHomeSpec.TITLE_LINE, counts.height)
        rule.onAllNodesWithText("≈", useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun nativeDigitsMatchXHeightWithOneStableBaseline() {
        for (scale in listOf(1f, 1.3f, 2f)) {
            val metrics = AgentRowTypography(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.MONOSPACE, 17f * scale)
            val flat = AgentRowTypography.ink(metrics.countPaint, "1")
            assertEquals(metrics.xHeight, flat.height(), 0.01f)
            val height = (22 * scale).toInt()
            assertEquals(height / 2f, metrics.baseline(height) - metrics.xHeight / 2, 0.5f)
            assertTrue(metrics.countPaint.textSize < metrics.titlePaint.textSize)
            println("row typography scale=$scale title=${metrics.titlePaint.textSize} xHeight=${metrics.xHeight} counts=${metrics.countPaint.textSize} baseline=${metrics.baseline(height)}")
        }
    }

    private fun show(feed: AgentFeed, status: AgentLinkStatus = AgentLinkStatus.Connected, dark: Boolean = false) =
        rule.setHappyContent(dark) { AgentHomeScreen("Studio", feed, status, accounts, actions) }

    /** Every bot hidden on the desktop: Bots keeps its title and + where the person may make one, and says nothing where they may not. */
    @Test
    fun withEveryBotHiddenBotsKeepsItsPlusOnlyWhereABotCanBeMade() {
        fun hidden(bot: String) = Wire.setting(com.slopus.happy.agent.DesktopSettings.BOT_PREFIX + bot, kotlinx.serialization.json.buildJsonObject { put("hidden", true) }, "v1")
        val feed = feed(Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
            tasks = listOf(Wire.task("t1", "Fix login redirect", Wire.agent("at1"))),
            memberships = listOf(Wire.membership("t1", "1")),
            userSettings = listOf(hidden("b1")),
        ))
        var asked = 0
        var canMake by androidx.compose.runtime.mutableStateOf(true)
        rule.setHappyContent {
            val shown = if (canMake) AgentHomeActions(onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {}, onNewBot = { asked++ }) else actions
            AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts, shown)
        }
        rule.onAllNodesWithTag(AgentHomeTags.row("agent-ab1")).assertCountEquals(0)
        rule.node(HomeSectionTags.add("bots")).performClick()
        assertEquals(1, asked)
        canMake = false
        rule.waitForIdle()
        rule.onAllNodesWithTag(HomeSectionTags.title("bots")).assertCountEquals(0)
        rule.node(HomeSectionTags.title("tasks")).assertExists()
    }

    @Test
    fun aPolicyVaultKeepsTheNormalRowAndOpensItsDocuments() {
        val policy = AgentFeedRow.Surface("policy", "Policy", "vault", locked = true)
        show(AgentFeed(loaded = true, rows = listOf(policy)))
        val row = rule.node(AgentHomeTags.row(policy.key))
        assertDp("vault row height", 48, row.bounds.height)
        val mark = rule.node(AgentHomeTags.ROW_MARK).bounds
        assertDp("lock tile width", AgentHomeSpec.mark, mark.width)
        assertDp("lock tile height", AgentHomeSpec.mark, mark.height)
        row.performClick()
        assertEquals(listOf(policy), surfaces)
    }

    @Test
    fun rowsHaveTheirHeightAndNoComposer() {
        show(feed())
        val top = rule.node(AgentHomeTags.row("section-places")).bounds
        assertDp("room above the first card", 8, top.height)
        assertBox("artifacts row", rule.node(AgentHomeTags.row("artifacts")).bounds, 0.dp, top.bottom, 411.dp, 48.dp)
        val bots = rule.node(AgentHomeTags.row("section-bots")).bounds
        val botsTitle = rule.node(HomeSectionTags.title("bots")).bounds
        assertDp("the bots' title 24 after", bots.top + 24.dp, botsTitle.top)
        assertDp("the bots' title over their card", botsTitle.bottom, bots.bottom)
        val bot = rule.node(AgentHomeTags.row("agent-ab1")).bounds
        assertBox("bot row", bot, 0.dp, bots.bottom, 411.dp, 48.dp)
        rule.node(AgentHomeTags.row("agent-at1")).assertExists()
        assertDp("task row height", 48, rule.node(AgentHomeTags.row("agent-at1")).bounds.height)
        assertDp("folder row height", 48, rule.node(AgentHomeTags.row("folder-p1")).bounds.height)
        // No text field anywhere on home.
        rule.onAllNodesWithTag(AgentSearchTags.FIELD, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun aChatSwipesToArchiveATaskToLeaveAndABotsRowStaysPut() {
        val archived = mutableListOf<String>()
        val acting = AgentHomeActions(
            onOpenConversation = { opened += it }, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
            onArchive = { row -> row.archive?.let { archived += "${it.kind} ${it.id}" } },
        )
        // As on Happy Cloud, where a task is left.
        rule.setHappyContent { AgentHomeScreen("Studio", AgentFeed.derive(catalog(sample), cloud = true), AgentLinkStatus.Connected, accounts, acting) }
        val list = rule.onNode(hasTestTag(AgentHomeTags.LIST))
        fun swipe(tag: String) {
            list.performScrollToNode(hasTestTag(tag))
            // From inside the card, as a finger would, across most of it.
            rule.node(tag).performTouchInput { swipeLeft(startX = right - (AgentHomeSpec.cardInset * 2).toPx(), endX = left + AgentHomeSpec.cardInset.toPx()) }
            rule.waitForIdle()
        }
        fun open(tag: String) = openCardSwipe(list, tag)
        fun action(tag: String) = rule.onNode(hasTestTag(FlatRowTags.ARCHIVE_ACTION) and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)

        // A short swipe stands a project's chat open on iOS's 84 Archive at the card's right edge: a pill inset 6 in it.
        val chat = AgentHomeTags.row("agent-ap1")
        open(chat)
        rule.onNode(hasContentDescription("Archive") and hasAnyAncestor(hasTestTag(chat)), useUnmergedTree = true).assertExists()
        val row = rule.node(chat).bounds
        val inset = CardSwipeSpec.pillInset
        assertBox(
            "archive pill", action(chat).bounds,
            row.right - AgentHomeSpec.cardInset - CardSwipeSpec.action + inset, row.top + inset, CardSwipeSpec.action - inset * 2, row.height - inset * 2,
        )
        assertEquals(emptyList<String>(), archived)
        action(chat).performClick()
        rule.waitForIdle()
        assertEquals(listOf("agent ap1"), archived)

        // A task's swipe leaves it (iOS's home), so nobody archives a team's task for everyone by a swipe.
        val task = AgentHomeTags.row("agent-at2")
        open(task)
        rule.onNode(hasContentDescription("Leave task") and hasAnyAncestor(hasTestTag(task)), useUnmergedTree = true).assertExists()
        rule.onAllNodes(hasContentDescription("Archive") and hasAnyAncestor(hasTestTag(task)), useUnmergedTree = true).assertCountEquals(0)
        action(task).performClick()
        rule.waitForIdle()
        assertEquals(listOf("agent ap1", "task t2"), archived)

        // A swipe across most of the card acts as it's let go.
        swipe(AgentHomeTags.row("agent-at1"))
        assertEquals(listOf("agent ap1", "task t2", "task t1"), archived)

        // A bot is never archived from home: its row doesn't move under the finger.
        val bot = AgentHomeTags.row("agent-ab1")
        list.performScrollToNode(hasTestTag(bot))
        val title = rule.onNode(hasTestTag(AgentHomeTags.ROW_TITLE) and hasAnyAncestor(hasTestTag(bot)), useUnmergedTree = true)
        val before = title.bounds.left
        swipe(bot)
        assertDp("the bot's title after a swipe", before, title.bounds.left)
        assertEquals(listOf("agent ap1", "task t2", "task t1"), archived)

        // Nor is a subtask, as on iOS: it goes with its task.
        val subtask = AgentHomeTags.row("agent-as1")
        list.performScrollToNode(hasTestTag(subtask))
        val subtaskTitle = rule.onNode(hasTestTag(AgentHomeTags.ROW_TITLE) and hasAnyAncestor(hasTestTag(subtask)), useUnmergedTree = true)
        val subtaskBefore = subtaskTitle.bounds.left
        swipe(subtask)
        assertDp("the subtask's title after a swipe", subtaskBefore, subtaskTitle.bounds.left)
        assertEquals(listOf("agent ap1", "task t2", "task t1"), archived)
    }

    @Test
    fun onAComputerATaskSwipesToArchive() {
        val archived = mutableListOf<Boolean>()
        val acting = AgentHomeActions(
            onOpenConversation = { opened += it }, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
            onArchive = { row -> archived += row.archive!!.leaves },
        )
        rule.setHappyContent { AgentHomeScreen("Studio", feed(sample), AgentLinkStatus.Connected, accounts, acting) }
        val task = AgentHomeTags.row("agent-at2")
        openCardSwipe(rule.onNode(hasTestTag(AgentHomeTags.LIST)), task)
        val inRow = hasAnyAncestor(hasTestTag(task))
        rule.onNode(hasContentDescription("Archive") and inRow, useUnmergedTree = true).assertExists()
        rule.onAllNodes(hasContentDescription("Leave task") and inRow, useUnmergedTree = true).assertCountEquals(0)
        rule.onNode(hasTestTag(FlatRowTags.ARCHIVE_ACTION) and inRow, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(listOf(false), archived)
    }

    /** TalkBack can't swipe a row: what its swipe does is an action of the row's own. */
    @Test
    fun talkBackLeavesATaskAndAsksToArchiveAWorkspaceWithoutASwipe() {
        val acted = mutableListOf<String>()
        val acting = AgentHomeActions(
            onOpenConversation = { opened += it }, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
            onArchive = { row -> acted += row.agentId },
            onArchiveWorkspace = { folder -> acted += folder.id },
        )
        rule.setHappyContent { AgentHomeScreen("Studio", AgentFeed.derive(catalog(sample), cloud = true), AgentLinkStatus.Connected, accounts, acting) }
        val list = rule.onNode(hasTestTag(AgentHomeTags.LIST))
        fun act(tag: String, label: String) {
            list.performScrollToNode(hasTestTag(tag))
            val named = SemanticsMatcher("has the action $label") { node -> node.config.getOrNull(SemanticsActions.CustomActions).orEmpty().any { it.label == label } }
            val action = rule.onNode(named and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.CustomActions].single { it.label == label }
            rule.runOnIdle { action.action() }
            rule.waitForIdle()
        }
        act(AgentHomeTags.row("agent-at2"), "Leave task")
        assertEquals(listOf("at2"), acted)
        act(AgentHomeTags.row("folder-w1"), "Archive workspace")
        // Asked first, as the swipe asks.
        assertEquals(listOf("at2"), acted)
        rule.onNodeWithText("Archive").performClick()
        rule.waitForIdle()
        assertEquals(listOf("at2", "w1"), acted)
    }

    /** A short swipe on [tag]'s row: past half the action, short of filling the row, so it stands open. */
    private fun openCardSwipe(list: androidx.compose.ui.test.SemanticsNodeInteraction, tag: String) {
        list.performScrollToNode(hasTestTag(tag))
        rule.node(tag).performTouchInput {
            val start = right - (AgentHomeSpec.cardInset * 2).toPx()
            swipeLeft(startX = start, endX = start - (CardSwipeSpec.action * 0.9f).toPx(), durationMillis = 600)
        }
        rule.waitForIdle()
    }

    @Test
    fun aWorkspaceRowSwipesToArchiveWorkspaceWhichAsksFirstAndAProjectRowHasNoSwipe() {
        val archived = mutableListOf<String>()
        val acting = AgentHomeActions(
            onOpenConversation = { opened += it }, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
            onArchiveWorkspace = { folder -> folder.archive?.let { archived += it.id } },
        )
        rule.setHappyContent { AgentHomeScreen("Studio", feed(sample), AgentLinkStatus.Connected, accounts, acting) }
        val list = rule.onNode(hasTestTag(AgentHomeTags.LIST))
        val workspaceTag = AgentHomeTags.row("folder-w1")
        list.performScrollToNode(hasTestTag(workspaceTag))
        val row = rule.node(workspaceTag)
        val inRow = hasAnyAncestor(hasTestTag(workspaceTag))
        fun swipe() {
            // From inside the card, as a finger would, across most of it.
            row.performTouchInput { swipeLeft(startX = right - (AgentHomeSpec.cardInset * 2).toPx(), endX = left + AgentHomeSpec.cardInset.toPx()) }
            rule.waitForIdle()
        }
        openCardSwipe(list, workspaceTag)
        rule.onNode(hasContentDescription("Archive workspace") and inRow, useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(FlatRowTags.ARCHIVE_ACTION) and inRow, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        // Nothing archived yet: it asks first, naming the workspace and what goes with it.
        assertEquals(emptyList<String>(), archived)
        rule.onNodeWithText("Archive “fix-scroll”?").assertExists()
        rule.onNodeWithText("Its chats are archived with it and anything running in it stops. Its folder is deleted, and an archived workspace can’t be brought back.").assertExists()
        rule.onNodeWithText("Cancel").performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String>(), archived)

        // Swiped across, it still asks first.
        swipe()
        assertEquals(emptyList<String>(), archived)
        rule.onNodeWithText("Archive").performClick()
        rule.waitForIdle()
        assertEquals(listOf("w1"), archived)

        // A project's own row has no swipe: the agent archives a project only as a whole.
        val projectTag = AgentHomeTags.row("folder-p1")
        list.performScrollToNode(hasTestTag(projectTag))
        rule.node(projectTag).performTouchInput { swipeLeft(startX = right - (AgentHomeSpec.cardInset * 2).toPx(), endX = left + AgentHomeSpec.cardInset.toPx()) }
        rule.waitForIdle()
        rule.onAllNodes(hasTestTag(FlatRowTags.ARCHIVE_ACTION) and hasAnyAncestor(hasTestTag(projectTag)), useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun theTopBarHasTheMenuAndNameLeftAndSettingsRightAndComposeFloatsBottomEnd() {
        show(feed())
        val bar = rule.node(AgentHomeTags.BAR).bounds
        val menu = rule.node(AccountMenuTags.BUTTON).bounds
        assertTrue(menu.left < 30.dp)
        rule.onNodeWithTag(AgentHomeTags.BAR, useUnmergedTree = true).assertExists()
        val settingsButton = rule.node(AgentHomeTags.SETTINGS).bounds
        // Search heads the list instead ([HomeSearchTest]).
        assertTrue(rule.node(AgentHomeTags.SEARCH).bounds.top >= bar.bottom)
        // The bar's outer glyphs stand on the rows' content inside the cards, 32 in: the avatar's left, settings' 24 glyph's right.
        assertDp("the account avatar 32 in, on the rows' marks", 32, (menu.left + menu.right) / 2 - 16.dp)
        assertDp("the settings glyph ends 32 in, where the rows' content does", bar.right - 32.dp, (settingsButton.left + settingsButton.right) / 2 + 12.dp)
        // Every bar control takes a full 48 touch (Compose widens a smaller one's), and is drawn whole inside the bar.
        val tags = mapOf("menu" to AccountMenuTags.BUTTON, "settings" to AgentHomeTags.SETTINGS)
        for ((label, rect) in listOf("menu" to menu, "settings" to settingsButton)) {
            val touch = rule.node(tags.getValue(label)).fetchSemanticsNode().touchBoundsInRoot
            val density = rule.density.density
            assertTrue("$label takes a 48 touch: $touch", touch.width / density >= 47.5f && touch.height / density >= 47.5f)
            assertTrue("$label is inside the bar", rect.left >= bar.left && rect.right <= bar.right && rect.top >= bar.top - 0.5.dp && rect.bottom <= bar.bottom + 0.5.dp)
        }
        // The title is the smaller bar title, not the 22sp headline.
        assertDp("title line", with(rule.density) { AgentHomeSpec.barTitle.lineHeight.toDp() }, rule.node(AgentHomeTags.TITLE).bounds.height)
        // Compose is a floating button, 16 in from the bottom end of the page.
        val compose = rule.node(AgentHomeTags.COMPOSE).bounds
        val list = rule.node(AgentHomeTags.LIST).bounds
        assertTrue("compose under the bar", compose.top > bar.bottom)
        assertDp("compose at the end", list.right - 16.dp, compose.right)
        assertDp("compose at the bottom", list.bottom - 16.dp, compose.bottom)
        assertDp("compose is a 56 FAB", 56, compose.width)
        // New work is "New Tab" (was "New thread", before that "New task").
        // The FAB, and Recent's + over its card.
        rule.onAllNodesWithContentDescription("New Tab", useUnmergedTree = true).assertCountEquals(2)
        rule.node(HomeSectionTags.add("tasks")).assertExists()
        rule.node(AgentHomeTags.COMPOSE).performClick()
        rule.node(AgentHomeTags.SETTINGS).performClick()
        assertEquals(1, composed)
        assertEquals(1, settings)
    }

    @Test
    fun withTheDrawerTheBarStartsWithItsMenuThenTheAccountWhichStillSwitches() {
        rule.setHappyContent {
            val nav = rememberNavController()
            val panel = remember(nav) { MainPanel(nav).apply { drawer = true } }
            CompositionLocalProvider(LocalMainPanel provides panel) { AgentHomeScreen("Studio", feed(), AgentLinkStatus.Connected, accounts, actions) }
        }
        val bar = rule.node(AgentHomeTags.BAR).bounds
        val drawer = rule.node(MainPanelTags.DRAWER).bounds
        val menu = rule.node(AccountMenuTags.BUTTON).bounds
        // The ☰'s 24 glyph on the rows' marks, 32 in, in a 48 target 4 in from the bar's (Material's icon button draws 40 of it).
        assertDp("the ☰ glyph 32 in", 32, (drawer.left + drawer.right) / 2 - 12.dp)
        val touch = rule.node(MainPanelTags.DRAWER).fetchSemanticsNode().touchBoundsInRoot
        assertTrue("the ☰ takes a 48 touch: $touch", touch.width / rule.density.density >= 47.5f)
        // The account's 48 follows the ☰'s target, 4 out, as in a bar's slot.
        assertBox("account button", menu, 16.dp + 4.dp + 48.dp + 4.dp, bar.bottom - 56.dp, 48.dp, 48.dp)
        assertDp("the title 16 after the avatar, as without the drawer", 16, rule.node(AgentHomeTags.TITLE).bounds.left - ((menu.left + menu.right) / 2 + 16.dp))
        // Settings is the drawer's; search stays.
        rule.onAllNodesWithTag(AgentHomeTags.SETTINGS, useUnmergedTree = true).assertCountEquals(0)
        rule.node(AgentHomeTags.SEARCH).assertExists()
        rule.node(AccountMenuTags.BUTTON).performClick()
        rule.node(AccountMenuTags.MENU).assertExists()
    }

    @Test
    fun theVoiceButtonIsImmediatelyLeftOfCompose() {
        var calls = 0
        val voiced = AgentHomeActions(onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {}, onVoice = { calls++ })
        rule.setHappyContent { AgentHomeScreen("Studio", feed(), AgentLinkStatus.Connected, accounts, voiced) }
        val compose = rule.node(AgentHomeTags.COMPOSE).bounds
        val voice = rule.node(AgentHomeTags.VOICE).bounds
        assertBox("voice", voice, compose.left - AgentHomeSpec.fabGap - 56.dp, compose.top, 56.dp, 56.dp)
        rule.onNodeWithContentDescription("Start voice call").performClick()
        assertEquals(1, calls)
    }

    @Test
    fun withoutAVoiceCallThereIsNoVoiceButton() {
        show(feed())
        rule.node(AgentHomeTags.VOICE).assertDoesNotExist()
    }

    /** Desktop c17b54ce: the first group is Activity and Artifacts; a Surface the person joined is no row. */
    @Test
    fun artifactsAloneIsTheFirstCard() {
        show(feed())
        val row = rule.node(AgentHomeTags.row("artifacts")).bounds
        assertDp("the bots' card follows", row.bottom, rule.node(AgentHomeTags.row("section-bots")).bounds.top)
        rule.onAllNodesWithTag(AgentHomeTags.row("surface-s4"), useUnmergedTree = true).assertCountEquals(0)
        for (gone in listOf("Documents", "TODOs", "Drive")) rule.onAllNodesWithText(gone, useUnmergedTree = true).assertCountEquals(0)
        rule.node(AgentHomeTags.row("artifacts")).performClick()
        assertEquals(1, artifacts)
        assertTrue(opened.isEmpty())
    }

    @Test
    fun theBarAndPageAreTheChatsSurface() {
        var surface = 0
        rule.setHappyContent(dark = true) {
            surface = com.slopus.happy.ui.theme.HappyTheme.colors.surface.toArgb()
            AgentHomeScreen("Studio", feed(), AgentLinkStatus.Connected, accounts, actions)
        }
        val bar = rule.node(AgentHomeTags.BAR).captureToImage().toPixelMap()
        // Glass over the page: its ground composites over the same colour and may round a step off it.
        val ground = bar[bar.width / 2, 4].toArgb()
        for (shift in listOf(16, 8, 0)) assertTrue((ground shr shift and 0xff) - (surface shr shift and 0xff) in -1..1)
        val list = rule.node(AgentHomeTags.LIST).captureToImage().toPixelMap()
        assertEquals(surface, list[list.width / 2, list.height - 4].toArgb())
    }

    @Test
    fun idleUpdatesMoveNoRow() {
        var current by mutableStateOf(feed())
        rule.setHappyContent { AgentHomeScreen("Studio", current, AgentLinkStatus.Connected, accounts, actions) }
        val before = listOf("agent-ab2", "agent-at1", "agent-at2", "agent-ap1").associateWith { rule.node(AgentHomeTags.row(it)).bounds }
        // Work starts and stops, results come in, a question is asked, a title is generated.
        var catalog = catalog(sample)
        catalog = catalog.apply(Wire.event("c1", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "idle") }))).catalog
        catalog = catalog.apply(Wire.event("c2", "agent.updated", Wire.updated("agentId", "ab2", "01", "02", buildJsonObject { put("status", "thinking"); put("pendingQuestionId", "q") }))).catalog
        catalog = catalog.apply(Wire.event("c3", "agent.updated", Wire.updated("agentId", "ap1", "01", "02", buildJsonObject { put("title", "A much longer generated title that will not fit on one line at all") }))).catalog
        current = AgentFeed.derive(catalog)
        rule.waitForIdle()
        before.forEach { (key, rect) -> assertEquals(key, rect, rule.node(AgentHomeTags.row(key)).bounds) }
    }

    @Test
    fun everySubtaskShowsUnderItsParentAndNothingFolds() {
        show(feed())
        val parent = rule.node(AgentHomeTags.row("agent-ab1")).bounds
        val sub = rule.node(AgentHomeTags.row("agent-as1")).bounds
        assertDp("subtask under its parent", parent.bottom, sub.top)
        assertDp("subtask row height", 48, sub.height)
        rule.onAllNodesWithText("1", useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun botsTasksAndProjectsWearAMarkAndSubtasksAndProjectConversationsNone() {
        show(feed())
        // Artifacts, the two bots, the three tasks and the project.
        rule.onAllNodesWithTag(AgentHomeTags.ROW_MARK, useUnmergedTree = true).assertCountEquals(7)
        val bot = rule.node(AgentHomeTags.row("agent-ab1")).bounds
        val mark = rule.onAllNodesWithTag(AgentHomeTags.ROW_MARK, useUnmergedTree = true)[1].bounds
        // The card 16 in from the window, the mark 16 in from the card.
        assertBox("bot mark", mark, 32.dp, bot.top + 9.dp, 30.dp, 30.dp)
        fun titleStart(title: String) = rule.onNodeWithText(title, useUnmergedTree = true).bounds.left
        assertDp("a bot's title follows its mark", 32 + 30 + 12, titleStart("Happy"))
        assertDp("a task's too", 32 + 30 + 12, titleStart("Fix login redirect"))
        assertDp("a subtask's starts under its parent's title", 32 + 42, titleStart("Review the PR"))
        assertDp("a project's title follows its mark", 32 + 30 + 12, titleStart("happy"))
        assertDp("its conversation a level in", 32 + 42, titleStart("Android home feed"))
        assertDp("a worktree a level in", 32 + 42, titleStart("fix-scroll"))
        assertDp("and its conversation two", 32 + 84, titleStart("Scroll jumps"))
        val task = rule.node(AgentHomeTags.row("agent-at1")).bounds
        val dividers = rule.onAllNodesWithTag(AgentHomeTags.ROW_DIVIDER, useUnmergedTree = true).fetchSemanticsNodes().map {
            with(rule.density) { it.boundsInRoot.left.toDp() to it.boundsInRoot.bottom.toDp() }
        }
        val under = dividers.single { (_, bottom) -> (bottom - task.bottom).value in -0.5f..0.5f }
        assertDp("the task's hairline runs from its title", 32 + 30 + 12, under.first)
    }

    @Test
    fun eachSectionIsOneTitledCardOfSingleLineRows() {
        show(feed())
        val single = with(rule.density) { AgentHomeSpec.TITLE_LINE.sp.toDp() }
        val titles = rule.onAllNodesWithTag(AgentHomeTags.ROW_TITLE, useUnmergedTree = true).fetchSemanticsNodes()
        assertTrue(titles.isNotEmpty())
        titles.forEach { assertDp("every title is one line", single, with(rule.density) { it.boundsInRoot.height.toDp() }) }
        // Every section under its title (Steve), and nothing said under a row's title.
        for (text in listOf("Bots", "Recent", "Projects")) rule.onAllNodesWithText(text, useUnmergedTree = true).assertCountEquals(1)
        for (text in listOf("Tasks", "Task", "Waiting for your answer")) rule.onAllNodesWithText(text, useUnmergedTree = true).assertCountEquals(0)
        // The tasks' card: 24 and its title after the bots', three rows back to back, a hairline between each and none under the last.
        val gap = rule.node(AgentHomeTags.row("section-tasks")).bounds
        assertDp("cards stand 24 and a title apart", 24.dp + rule.node(HomeSectionTags.title("tasks")).bounds.height, gap.height)
        assertDp("after the bots' last row", rule.node(AgentHomeTags.row("agent-ab2")).bounds.bottom, gap.top)
        val rows = listOf("agent-at1", "agent-at2", "agent-at3").map { rule.node(AgentHomeTags.row(it)).bounds }
        assertDp("the card starts after its gap", gap.bottom, rows[0].top)
        rows.zipWithNext().forEach { (a, b) -> assertDp("rows touch", a.bottom, b.top) }
        val dividers = rule.onAllNodesWithTag(AgentHomeTags.ROW_DIVIDER, useUnmergedTree = true).fetchSemanticsNodes()
            .map { with(rule.density) { it.boundsInRoot.bottom.toDp() } }
        rows.dropLast(1).forEach { row -> assertTrue(dividers.any { (it - row.bottom).value in -0.5f..0.5f }) }
        assertTrue(dividers.none { (it - rows.last().bottom).value in -0.5f..0.5f })
    }

    @Test
    fun aBotsPictureIsReadFromTheAgentOnce() {
        val read = CopyOnWriteArrayList<String>()
        val pictures = AgentPictures("agent-connection-1") { path -> read += path; ByteArray(0) }
        val bootstrap = Wire.bootstrap(
            bots = listOf(
                Wire.bot("b1", "Happy", Wire.agent("ab1"), thumbhash = "nvgJPJpwd3eAh4d3d4eAcAj4eA=="),
                Wire.bot("b2", "Research", Wire.agent("ab2"), orderKey = "2"),
            ),
        )
        rule.setHappyContent {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                AgentHomeScreen("Studio", feed(bootstrap), AgentLinkStatus.Connected, accounts, actions)
            }
        }
        // The image loader asks on its own thread, which waitForIdle does not wait for.
        rule.waitUntil(5_000) { read.isNotEmpty() }
        rule.waitForIdle()
        // At the rendition its mark is drawn at (`?size=`), as every entity's picture.
        assertEquals(listOf("/v0/bots/b1/avatar?size=128"), read.toList())
        // Artifacts and the two bots.
        rule.onAllNodesWithTag(AgentHomeTags.ROW_MARK, useUnmergedTree = true).assertCountEquals(3)
    }

    /** A bot without a picture, a task and a project without one wear the placeholder their own ids pick, as on happy-ios. */
    @Test
    fun marksWithoutAPictureAreTheirIdsPlaceholders() {
        show(feed())
        fun wears(rowKey: String): Int = rule.onNode(
            SemanticsMatcher.keyIsDefined(PlaceholderIndexKey) and hasAnyAncestor(hasTestTag(AgentHomeTags.row(rowKey))),
            useUnmergedTree = true,
        ).fetchSemanticsNode().config[PlaceholderIndexKey]
        assertEquals(AvatarPlaceholder.index("b1"), wears("agent-ab1"))
        assertEquals(AvatarPlaceholder.index("t2"), wears("agent-at2"))
        assertEquals(AvatarPlaceholder.index("p1"), wears("folder-p1"))
    }

    @Test
    fun aProjectsPictureIsReadToo() {
        val read = CopyOnWriteArrayList<String>()
        val pictures = AgentPictures("agent-connection-1") { path -> read += path; ByteArray(0) }
        val bootstrap = Wire.bootstrap(projects = listOf(Wire.project("p1", "happy", emptyList(), avatar = "image", thumbhash = "3OcRJYB4d3h3iIeHeEh3eIhw+j2w")))
        rule.setHappyContent {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                AgentHomeScreen("Studio", feed(bootstrap), AgentLinkStatus.Connected, accounts, actions)
            }
        }
        // The image loader asks on its own thread, which waitForIdle does not wait for.
        rule.waitUntil(5_000) { read.isNotEmpty() }
        rule.waitForIdle()
        assertEquals(listOf("/v0/projects/p1/avatar"), read.toList())
    }

    @Test
    fun aRowAddedAboveKeepsTheReaderWhereTheyAre() {
        var current by mutableStateOf(feed(big(60)))
        rule.setHappyContent { AgentHomeScreen("Studio", current, AgentLinkStatus.Connected, accounts, actions) }
        rule.node(AgentHomeTags.LIST).performScrollToIndex(30)
        rule.waitForIdle()
        val anchor = rule.onAllNodesWithTag(AgentHomeTags.LIST, useUnmergedTree = true)[0]
        val before = rule.node(AgentHomeTags.row("agent-at30")).bounds
        // A new task joins at the top, and one far above changes.
        val catalog = catalog(big(60))
            .withTask(Wire.task("tn", "Brand new", Wire.agent("atn")))
            .apply(Wire.event("c1", "agent.updated", Wire.updated("agentId", "at2", "01", "02", buildJsonObject { put("status", "thinking") }))).catalog
        current = AgentFeed.derive(catalog)
        rule.waitForIdle()
        anchor.assertExists()
        assertEquals(before, rule.node(AgentHomeTags.row("agent-at30")).bounds)
    }

    @Test
    fun searchLiesOverHomeAndLeavesItWhereItWas() {
        show(feed(big(40)))
        val row = rule.node(AgentHomeTags.row("agent-at5")).bounds
        val bar = rule.node(AgentHomeTags.BAR).bounds

        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        // They start under what search looks in, a finger's 48 right under the bar.
        val clear = bar.bottom + 48.dp

        rule.node(AgentSearchTags.FIELD).performTextInput("number 3")
        rule.waitForIdle()
        // A found row, the grouped list's 8 under them, says what it is under its title, as desktop's palette does.
        val found = rule.node(AgentSearchTags.result("agent:at3")).bounds
        assertBox("a found row", found, 0.dp, clear + 8.dp, 411.dp, 66.dp)
        rule.node(AgentSearchTags.FIELD).performTextReplacement("zzzz")
        rule.waitForIdle()
        val none = rule.node(AgentSearchTags.NO_RESULTS)
        none.assertTextEquals("Nothing found")
        assertDp("nothing found stands 32 under where the results start", clear + 32.dp, none.bounds.top)

        // What a result opens leaves the search as it was, for coming back.
        rule.node(AgentSearchTags.FIELD).performTextReplacement("number 3")
        rule.node(AgentSearchTags.result("agent:at3")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("at3"), opened)
        rule.node(AgentSearchTags.FIELD).assertTextEquals("number 3")
        rule.node(AgentSearchTags.result("agent:at3")).assertExists()

        // Closed, home's rows and scroll are as they were.
        rule.node(AgentSearchTags.CLOSE).performClick()
        rule.waitForIdle()
        assertEquals(row, rule.node(AgentHomeTags.row("agent-at5")).bounds)
        assertEquals(bar, rule.node(AgentHomeTags.BAR).bounds)
    }

    /**
     * iOS 50f34ed9f: rows keep their place through a width change. The
     * tablet shell swaps the phone's home for the sidebar's at 840, and the
     * sidebar leaves while hidden; either way home comes back where it was,
     * and another connection never opens on that place.
     */
    @Test
    fun homeComesBackWhereItWasAfterLeavingTheComposition() {
        val graph = com.slopus.happy.AppGraph(androidx.test.core.app.ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", com.slopus.happy.testing.SoftwareKeys(), databaseName = null)
        var shown by mutableStateOf(true)
        var id by mutableStateOf("agent-connection-1")
        val many = feed(big(40))
        rule.setHappyContent {
            if (shown) AgentHomeScreen("Studio", many, AgentLinkStatus.Connected, accounts, actions, listState = rememberAgentHomeListState(graph, id))
        }
        rule.node(AgentHomeTags.LIST).performScrollToIndex(20)
        rule.waitForIdle()
        val row = rule.node(AgentHomeTags.row("agent-at20")).bounds
        shown = false
        rule.waitForIdle()
        shown = true
        rule.waitForIdle()
        assertEquals(row, rule.node(AgentHomeTags.row("agent-at20")).bounds)
        id = "agent-connection-2"
        rule.waitForIdle()
        rule.node(AgentHomeTags.row("artifacts")).assertExists()
    }

    /** iOS 8f745821b, 1a3b026a9: focused with nothing typed, the bots and tasks last active, with no title. */
    @Test
    fun anEmptySearchShowsTheBotsAndTasksLastActive() {
        show(feed())
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        val tops = listOf("agent-at1", "agent-ab1", "agent-ab2", "agent-at2", "agent-at3").map { rule.node(AgentSearchTags.result(it)).bounds.top }
        assertEquals(tops.sorted(), tops)
        rule.onAllNodesWithTag(AgentSearchTags.result("agent-as1"), useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(AgentSearchTags.result("artifacts"), useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(AgentSearchTags.NO_RESULTS, useUnmergedTree = true).assertCountEquals(0)
    }

    /** HomeSearchPresentationLayout: pulled down from their top, the results close search when let go far enough, not short of it. */
    @Test
    fun aPullFromTheResultsTopClosesSearch() {
        show(feed())
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        // The bar and the scopes under it keep their touches: the pull starts below them.
        val below = rule.node(SearchScopeTags.ROW).bounds.bottom + 8.dp
        rule.node(AgentSearchTags.RESULTS).performTouchInput { swipeDown(startY = below.toPx(), endY = (below + 40.dp).toPx(), durationMillis = 1_000) }
        rule.waitForIdle()
        rule.node(AgentSearchTags.FIELD).assertExists()
        rule.node(AgentSearchTags.RESULTS).performTouchInput { swipeDown(startY = below.toPx(), endY = (below + 160.dp).toPx()) }
        rule.waitForIdle()
        rule.onAllNodesWithTag(AgentSearchTags.FIELD, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(AgentSearchTags.RESULTS, useUnmergedTree = true).assertCountEquals(0)
    }

    /**
     * Search's one flat card: a worktree's chat stands at the card's edge,
     * without its project and worktree over it, and says where it is under
     * its title, as desktop's palette does.
     */
    @Test
    fun aNestedMatchStandsAlone() {
        show(feed())
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("jumps")
        rule.waitForIdle()
        val chat = rule.node(AgentSearchTags.result("agent:aw1")).bounds
        assertBox("the chat, the card's only row", chat, 0.dp, rule.node(com.slopus.happy.ui.components.GlassBarTags.BAR).bounds.bottom + 48.dp + 8.dp, 411.dp, 66.dp)
        rule.onNodeWithText("happy / fix-scroll").assertExists()
        rule.onAllNodesWithTag(AgentSearchTags.result("project:p1"), useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(AgentSearchTags.result("agent:ap1"), useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun searchFindsActionsAndSettings() {
        show(feed())
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("appear")
        rule.waitForIdle()
        rule.node(AgentSearchTags.result("entry-${AgentSettingsTags.APPEARANCE}")).assertExists()
        // happy-ios 7a605f6ce: "New Tab", and "New Tab with a picture" opening new work with "+"'s sheet up.
        rule.node(AgentSearchTags.FIELD).performTextReplacement("new tab")
        rule.onNodeWithText("New Tab with a picture").assertExists()
        rule.node(AgentSearchTags.result("entry-new-work-picture")).performClick()
        assertEquals(1, composedWithPicture)
        // New work takes the screen, so the search gives it back first.
        rule.waitForIdle()
        rule.onAllNodesWithTag(AgentSearchTags.FIELD, useUnmergedTree = true).assertCountEquals(0)
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("new tab")
        rule.node(AgentSearchTags.result("entry-new-work")).performClick()
        assertEquals(1, composed)
        rule.waitForIdle()
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("connect")
        rule.onNodeWithText("Connect Happy Agent").assertExists()
        rule.node(AgentSearchTags.FIELD).performTextReplacement("Settings")
        rule.node(AgentSearchTags.result("entry-settings")).performClick()
        assertEquals(1, settings)
        // Nothing that takes the connection away: as iOS's SettingsIndex, Disconnect isn't offered.
        rule.node(AgentSearchTags.FIELD).performTextReplacement("disconnect")
        rule.waitForIdle()
        rule.node(AgentSearchTags.NO_RESULTS).assertExists()
    }

    /**
     * Search's phone half: a Surface not joined and the artifacts, a todo
     * list among them, in the one card with home's rows, read while search
     * is open; an artifact opens itself.
     */
    @Test
    fun searchFindsSurfacesAndArtifactsAfterHomesRows() {
        var reads = 0
        val sources = AgentSearchSources(
            surfaces = listOf(AgentSearchSources.Surface(AgentFeedRow.Surface("v2", "Plan for Q3", "vault"), joined = false)),
            artifacts = listOf(
                AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("l2", 1, "todo", "Plan the offsite", followsLatest = true)),
                AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("a1", 2, "html", "Sprint plan", followsLatest = true)),
            ),
        )
        rule.setHappyContent { AgentHomeScreen("Studio", feed(), AgentLinkStatus.Connected, accounts, actions, searchSources = { reads++; sources }) }
        assertEquals(0, reads)
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("plan")
        rule.waitForIdle()
        assertTrue(reads >= 1)
        // One card, as desktop ranks it: the task and the todo list that start with it, the vault not joined; then the artifact a word of which does.
        val home = rule.node(AgentSearchTags.result("agent:at3")).bounds
        val list = rule.node(AgentSearchTags.result("artifact:l2")).bounds
        val vault = rule.node(AgentSearchTags.result("surface:v2")).bounds
        val artifact = rule.node(AgentSearchTags.result("artifact:a1")).bounds
        assertTrue(home.bottom <= list.top && list.bottom <= vault.top && vault.bottom <= artifact.top)
        // Each says what it is, or where, on a second line: 66 high.
        for (row in listOf(list, vault, artifact)) assertDp("result row height", 66, row.height)
        rule.node(AgentSearchTags.result("artifact:l2")).performClick()
        rule.node(AgentSearchTags.result("artifact:a1")).performClick()
        assertEquals(listOf("l2", "a1"), openedArtifacts)
        // What a result opens leaves the search for coming back.
        rule.node(AgentSearchTags.FIELD).assertExists()
    }

    /**
     * Search's daemon half, asked once the typing rests: what it finds
     * joins the card by key, a content match with its line under its name,
     * and a vault file opens its vault's page. The phone's rows are there
     * before it answers.
     */
    @Test
    fun whatTheDaemonFindsJoinsTheCard() {
        val asked = mutableListOf<String>()
        val vaultItems = mutableListOf<String>()
        val opening = AgentHomeActions(onOpenConversation = { opened += it }, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {}, onOpenVaultItem = { surfaceId, id, folder, name -> vaultItems += "$surfaceId/$id/$folder/$name" })
        val answer = { query: String ->
            com.slopus.happy.search.SearchAnswer(
                query,
                listOf(com.slopus.happy.search.SearchHit.VaultFile("vault_file:f1", 1, "v1", "f1", "Number plan.md", "/Docs/Number plan.md", match = "content", line = 3, snippet = "the plan moves to Friday")),
            )
        }
        // The daemon answers only when let.
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        val search: suspend (String, com.slopus.happy.search.SearchScope) -> com.slopus.happy.search.SearchAnswer? = { query, _ ->
            asked += query
            gate.await()
            answer(query)
        }
        rule.setHappyContent { AgentHomeScreen("Studio", feed(), AgentLinkStatus.Connected, accounts, opening, search = search) }
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("plan")
        rule.waitForIdle()
        // The phone's own row at once, before the typing has rested long enough to ask.
        rule.node(AgentSearchTags.result("agent:at3")).assertExists()
        assertTrue(asked.isEmpty())
        rule.mainClock.advanceTimeBy(200)
        rule.waitForIdle()
        // Asked once, for what was typed; until it answers, the phone's rows alone.
        assertEquals(listOf("plan"), asked)
        rule.onAllNodesWithTag(AgentSearchTags.result("vault_file:f1"), useUnmergedTree = true).assertCountEquals(0)
        gate.complete(Unit)
        rule.waitForIdle()
        val file = rule.node(AgentSearchTags.result("vault_file:f1"))
        rule.onNodeWithText("the plan moves to Friday").assertExists()
        assertDp("a row with its line", 66, file.bounds.height)
        file.performClick()
        assertEquals(listOf("v1/f1/false/Number plan.md"), vaultItems)
    }

    /**
     * iOS's home search over `SettingsIndex.computer`: the settings it
     * finds are the connection's settings rows, under Settings, and a tap
     * hands that row (its id and page) to be opened there.
     */
    @Test
    fun searchJumpsToASettingsRow() {
        show(feed())
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("hide")
        rule.waitForIdle()
        rule.onNodeWithText("Settings").assertExists()
        rule.node(AgentSearchTags.result("entry-${AgentPagesTags.HIDE_PROJECTS_ROW}")).performClick()
        rule.waitForIdle()
        assertEquals(listOf(AgentPagesTags.HIDE_PROJECTS_ROW to AgentSettingsPlace.Appearance), settingsRows.map { it.id to it.place })

        rule.node(AgentSearchTags.FIELD).performTextReplacement("privacy")
        rule.node(AgentSearchTags.result("entry-${SettingsTags.PRIVACY}")).performClick()
        rule.waitForIdle()
        assertEquals(listOf(SettingsTags.PRIVACY to AgentSettingsPlace.Settings), settingsRows.drop(1).map { it.id to it.place })
        // The name is changed in the server's Edit alone: search offers no ask for it.
        rule.node(AgentSearchTags.FIELD).performTextReplacement("change agent name")
        rule.waitForIdle()
        rule.node(AgentSearchTags.result("entry-${AgentSettingsTags.ASK_NAME}")).assertDoesNotExist()
        assertEquals(0, settings)
    }

    @Test
    fun theLinkDroppingAndComingBackMovesNothing() {
        val rows = feed()
        var status by mutableStateOf(AgentLinkStatus.Connected)
        rule.setHappyContent { AgentHomeScreen("Studio", rows, status, accounts, actions) }
        val bar = rule.node(AgentHomeTags.BAR).bounds
        val title = rule.node(AgentHomeTags.TITLE).bounds
        val first = rule.node(AgentHomeTags.row("section-places")).bounds
        // Online says nothing: the name stands alone.
        rule.onAllNodesWithTag(AgentHomeTags.STATUS, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithText("online", useUnmergedTree = true).assertCountEquals(0)
        val flips = listOf(AgentLinkStatus.Connecting, AgentLinkStatus.Connected, AgentLinkStatus.Revoked, AgentLinkStatus.Connecting, AgentLinkStatus.Connected)
        for (next in flips) {
            status = next
            rule.waitForIdle()
            assertEquals("bar, on $next", bar, rule.node(AgentHomeTags.BAR).bounds)
            // A pairing to redo is said by the list's first row, which pushes the rows down (iOS ba0d7da0e).
            if (next == AgentLinkStatus.Revoked) {
                val notice = rule.node(AgentHomeTags.BANNER).bounds
                rule.onNodeWithText("This phone was removed in Happy Agent. Connect the agent again to use it.", useUnmergedTree = true).assertExists()
                val pushed = rule.node(AgentHomeTags.row("section-places")).bounds
                assertDp("notice content at the top with its 8 outer and 16 inner padding", first.top + 24.dp, notice.top)
                assertTrue("the rows pushed under it", pushed.top >= notice.bottom && pushed.top > first.top)
            } else {
                rule.onAllNodesWithTag(AgentHomeTags.BANNER, useUnmergedTree = true).assertCountEquals(0)
                assertEquals("first row, on $next", first, rule.node(AgentHomeTags.row("section-places")).bounds)
            }
            // Not connected, for whatever reason, is connecting, standing in the name's place: never offline.
            if (next != AgentLinkStatus.Connected) {
                rule.onAllNodesWithTag(AgentHomeTags.TITLE, useUnmergedTree = true).assertCountEquals(0)
                rule.node(AgentHomeTags.STATUS).assertExists()
                rule.onNodeWithText("Connecting…", useUnmergedTree = true).assertExists()
            } else {
                assertEquals("title, on $next", title, rule.node(AgentHomeTags.TITLE).bounds)
                rule.onAllNodesWithTag(AgentHomeTags.STATUS, useUnmergedTree = true).assertCountEquals(0)
            }
            rule.onAllNodes(hasStateDescription("offline"), useUnmergedTree = true).assertCountEquals(0)
        }
    }

    @Test
    fun syncAllAsksAndItsNewsGivesWayToAProblem() {
        var asked = 0
        var info by mutableStateOf<String?>("Syncing chats: 5 of 12")
        var status by mutableStateOf(AgentLinkStatus.Connected)
        rule.setHappyContent {
            AgentHomeScreen(
                "Studio", feed(), status, accounts, actions,
                chatSync = com.slopus.happy.agent.ChatSyncProgress(running = true, done = 5, total = 12, asked = true),
                onSyncAll = { asked++ }, info = info,
            )
        }
        rule.node(AgentHomeTags.SYNC_ALL).performClick()
        assertEquals(1, asked)
        rule.node(AgentHomeTags.BANNER).assertExists()
        rule.onNodeWithText("Syncing chats: 5 of 12", useUnmergedTree = true).assertExists()
        // The link's problem says first; the news waits.
        status = AgentLinkStatus.Revoked
        rule.waitForIdle()
        rule.onAllNodesWithText("Syncing chats: 5 of 12", useUnmergedTree = true).assertCountEquals(0)
        rule.onNodeWithText("This phone was removed in Happy Agent. Connect the agent again to use it.", useUnmergedTree = true).assertExists()
        status = AgentLinkStatus.Connected
        info = null
        rule.waitForIdle()
        rule.onAllNodesWithTag(AgentHomeTags.BANNER, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun withoutSyncAllThereIsNoButton() {
        rule.setHappyContent { AgentHomeScreen("Studio", feed(), AgentLinkStatus.Connected, accounts, actions) }
        rule.onAllNodesWithTag(AgentHomeTags.SYNC_ALL, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun loadingUnavailableAndEmptyHaveTheirOwnPages() {
        var status by mutableStateOf(AgentLinkStatus.Connecting)
        var current by mutableStateOf(AgentFeed.Empty)
        rule.setHappyContent { AgentHomeScreen("Studio", current, status, accounts, actions) }
        rule.node(AgentHomeTags.SPINNER).assertExists()
        rule.node(AgentHomeTags.STATUS).assertExists()
        // A link that only doesn't answer keeps loading, connecting: no page says it is offline, no notice.
        rule.onAllNodesWithTag(AgentHomeTags.BANNER, useUnmergedTree = true).assertCountEquals(0)
        status = AgentLinkStatus.Revoked
        rule.waitForIdle()
        rule.node(AgentHomeTags.UNAVAILABLE).assertExists()
        rule.onNodeWithText("This phone was removed in Happy Agent. Connect the agent again to use it.", useUnmergedTree = true).assertExists()
        // With a cached home: the rows, the notice, and connecting in the name's place.
        current = feed()
        rule.waitForIdle()
        rule.node(AgentHomeTags.row("agent-ab1")).assertExists()
        rule.node(AgentHomeTags.BANNER).assertExists()
        rule.node(AgentHomeTags.STATUS).assertExists()
        status = AgentLinkStatus.Connecting
        rule.waitForIdle()
        rule.onAllNodesWithTag(AgentHomeTags.BANNER, useUnmergedTree = true).assertCountEquals(0)
        status = AgentLinkStatus.Connected
        current = feed(Wire.bootstrap())
        rule.waitForIdle()
        rule.node(AgentHomeTags.EMPTY).assertExists()
        rule.onAllNodesWithTag(AgentHomeTags.STATUS, useUnmergedTree = true).assertCountEquals(0)
    }


    @Test
    fun rowsGrowWithTheFontButStayFixed() {
        var row = 0.dp
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                row = AgentHomeSpec.rowHeight()
                AgentHomeScreen("Studio", feed(), AgentLinkStatus.Connected, accounts, actions)
            }
        }
        // The line scales as Android 14 scales it (non-linearly); the paddings don't.
        assertTrue("taller than at 1.0", row > 56.dp)
        assertDp("conversation row", row, rule.node(AgentHomeTags.row("agent-ab1")).bounds.height)
        assertDp("folder row", row, rule.node(AgentHomeTags.row("folder-p1")).bounds.height)
    }
}
