package com.slopus.happy.ui.content

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.ContentTask
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.conversation.ConversationAbout
import com.slopus.happy.ui.conversation.ConversationAboutEmpty
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.viewers.ViewersRoom
import com.slopus.happy.ui.viewers.ViewersRow
import com.slopus.happy.ui.viewers.ViewersTags
import com.slopus.happy.viewers.Viewer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The parts of a document's or todo list's screens: its row, its bar and its conversation's empty page. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ContentLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val plan = ContentTask(ContentKind.Document, "a", "task-a", "Launch plan", writes = true)
    private val groceries = ContentTask(ContentKind.TodoList, "l", "task-l")

    /** The bar: a 28 picture 10 before the title, and what is said under it. */
    @Test fun theHeadingHoldsItsPictureAndTitle() {
        var pictures = 0
        rule.setHappyContent { ContentHeading(plan, naming = false, subtitle = "Saved", room = ViewersRoom(), onNamed = {}, onPicture = { pictures++ }, onTitle = {}) }
        val picture = rule.node(ContentTags.PICTURE).bounds
        assertDp("picture", ContentSpec.picture, picture.width)
        assertDp("title", picture.right + ContentSpec.pictureGap, rule.node(ContentTags.TITLE).bounds.left)
        assertDp("the state under the title", rule.node(ContentTags.TITLE).bounds.left, rule.node(ContentTags.LABEL).bounds.left)
        rule.node(ContentTags.PICTURE).performClick()
        assertEquals(1, pictures)
    }

    /** Someone who only reads has words for a title, and what stands in for a name where there is none. */
    @Test fun theHeadingOfAReaderIsWords() {
        rule.setHappyContent { ContentHeading(groceries, naming = false, subtitle = "View only", room = ViewersRoom(), onNamed = {}, onPicture = null, onTitle = {}) }
        rule.onNodeWithText("Untitled list").assertExists()
        rule.onNode(androidx.compose.ui.test.hasSetTextAction()).assertDoesNotExist()
    }

    /** What the chat offers is the kind's, and a reader's never edits; one tapped is sent as it reads. */
    @Test fun theEmptyChatOffersWhatTheirAccessAllows() {
        val abouts = HashMap<Pair<ContentKind, Boolean>, ConversationAbout>()
        val sent = ArrayList<String>()
        rule.setHappyContent {
            for (content in listOf(plan, groceries)) for (writes in listOf(true, false)) abouts[content.kind to writes] = contentAbout(content.copy(writes = writes))
            ConversationAboutEmpty(abouts.getValue(ContentKind.Document to false), { sent += it })
        }
        assertEquals("Launch plan", abouts.getValue(ContentKind.Document to true).title)
        assertEquals("Untitled list", abouts.getValue(ContentKind.TodoList to true).title)
        assertEquals(listOf(3, 3, 3, 3), abouts.values.map { it.suggestions.size })
        assertEquals(
            listOf("Improve the writing", "Continue writing where it ends", "Tidy up this list", "Split big todos into smaller ones"),
            listOf(ContentKind.Document, ContentKind.TodoList).flatMap { kind -> abouts.getValue(kind to true).suggestions - abouts.getValue(kind to false).suggestions.toSet() },
        )
        rule.onNodeWithText("Ask the agent about this document.").assertExists()
        rule.onNodeWithText("What are the key points?").performClick()
        assertEquals(listOf("What are the key points?"), sent)
    }

    @Test fun someoneWhoCantSendIsOfferedNothingToTap() {
        rule.setHappyContent { ConversationAboutEmpty(contentAbout(plan.copy(writes = false)), null) }
        rule.onNodeWithText("Ask the agent about this document.").assertExists()
        rule.onNodeWithText("What are the key points?").assertDoesNotExist()
    }

    /** In the app's sidebar each is its task's own row: its kind's mark where it has no picture, a small one on the picture where it has. */
    @Test fun theSidebarHoldsThemAsTheTasksTheyAre() {
        val opened = ArrayList<String>()
        fun row(id: String, title: String?, kind: ContentKind?, icon: EntityIcon? = null) = AgentFeedRow.Conversation(
            id, title, ConversationKind.Task, 0, taskId = "task-$id", seed = "task-$id", ownIcon = icon != null, icon = icon, content = kind,
        )
        val feed = com.slopus.happy.agent.AgentFeed(loaded = true, rows = listOf(
            AgentFeedRow.Section(com.slopus.happy.agent.AgentFeedSection.Tasks),
            row("a", "Launch plan", ContentKind.Document).copy(shared = true),
            row("t", "Offsite packing", ContentKind.TodoList, suitcase),
            row("n", null, ContentKind.TodoList),
            row("s", "Ship the Android sidebar", null),
            row("q", "Website relaunch", ContentKind.Quest),
            row("p", "Paddle", ContentKind.Artifact),
        ))
        rule.setHappyContent {
            com.slopus.happy.ui.connection.AgentHomeScreen(
                "Acme", feed, com.slopus.happy.agent.AgentLinkStatus.Connected,
                com.slopus.happy.ui.home.AccountMenu(listOf(com.slopus.happy.ui.home.AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
                com.slopus.happy.ui.connection.AgentHomeActions({ opened += it }, {}, {}, {}, {}, {}),
            )
        }
        rule.waitForIdle()
        for (words in listOf("Launch plan", "Offsite packing", "Untitled list", "Ship the Android sidebar")) rule.onNodeWithText(words).assertExists()
        fun marks(kind: ContentKind) = rule.onAllNodes(androidx.compose.ui.test.hasTestTag(ContentTags.mark(kind)), useUnmergedTree = true).fetchSemanticsNodes().size
        assertEquals("one document, two lists", listOf(1, 2), listOf(marks(ContentKind.Document), marks(ContentKind.TodoList)))
        assertTrue(rule.onAllNodes(androidx.compose.ui.test.hasTestTag(AgentHomeTags.ROW_MARK), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertEquals("a quest", 1, marks(ContentKind.Quest))
        assertEquals("an artifact", 1, marks(ContentKind.Artifact))
        assertEquals("the one others have too says so", 1, rule.onAllNodes(androidx.compose.ui.test.hasTestTag(AgentHomeTags.ROW_SHARED), useUnmergedTree = true).fetchSemanticsNodes().size)
        shot("sidebar")
        rule.onNodeWithText("Launch plan").performClick()
        rule.onNodeWithText("Offsite packing").performClick()
        assertEquals(listOf("a", "t"), opened)
    }

    private val suitcase = EntityIcon.task(kotlinx.serialization.json.buildJsonObject {
        put("id", kotlinx.serialization.json.JsonPrimitive("task-t"))
        put("avatar", kotlinx.serialization.json.buildJsonObject {
            put("kind", kotlinx.serialization.json.JsonPrimitive("emoji")); put("emoji", kotlinx.serialization.json.JsonPrimitive("🧳"))
        })
    })

    /** The chat itself: the ordinary conversation, headed by the document's name, its suggestions over the composer. */
    @Test fun itsChatIsTheOrdinaryConversationUnderItsName() {
        val sent = ArrayList<String>()
        val agent = com.slopus.happy.conversation.AgentInfo("a1", "w1", null, "Agent", "idle", null, null, 1, 1, 0, 2)
        rule.setHappyContent {
            com.slopus.happy.ui.conversation.ConversationScreen(
                com.slopus.happy.conversation.ConversationState(created = true, loaded = true, agent = agent),
                com.slopus.happy.ui.conversation.ConversationScreenActions(onSuggestion = { sent += it }),
                about = contentAbout(plan),
            )
        }
        rule.waitForIdle()
        rule.onNodeWithText("Launch plan").assertExists()
        shot("agent-chat")
        rule.onNodeWithText("Improve the writing").performClick()
        assertEquals(listOf("Improve the writing"), sent)
    }

    private var viewers by mutableStateOf<List<Viewer>?>(null)
    private var focus: FocusManager? = null
    private fun crowd(count: Int) = (1..count).map { Viewer("u$it", here = true, lastSeenAt = 1_000) }

    /** A page's bar as it is, and under it an ordinary one with the same people, whose slot is a whole one. */
    private fun bar(content: ContentTask) = rule.setHappyContent {
        val room = androidx.compose.runtime.remember { ViewersRoom() }
        focus = LocalFocusManager.current
        Column {
            com.slopus.happy.ui.components.TopBar(
                navigationIcon = { com.slopus.happy.ui.connection.BarIconButton(com.slopus.happy.ui.components.Ionicon.ArrowBack, "Back", {}) },
                title = { ContentHeading(content, naming = false, subtitle = "Saved", room = room, onNamed = {}, onPicture = {}, onTitle = {}) },
                modifier = Modifier.testTag("page"),
                actions = {
                    ViewersRow(viewers, emptyMap(), clock = { 1_000 }, room = room)
                    ContentMenu(content, onSidebar = {}, onPrivate = null, onEdit = null, onLink = {}, onPast = {}, onDetails = {})
                },
            )
            com.slopus.happy.ui.components.TopBar(
                navigationIcon = {}, title = { androidx.compose.material3.Text("Chat") },
                actions = {
                    ViewersRow(viewers, emptyMap(), clock = { 1_000 })
                    ContentMenu(content, onSidebar = {}, onPrivate = null, onEdit = null, onLink = {}, onPast = {}, onDetails = {})
                },
            )
        }
    }

    private fun all(tag: String) = rule.onAllNodes(androidx.compose.ui.test.hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes()
        .map { node -> node.boundsInRoot.let { r -> with(rule.density) { DpRect(r.left.toDp(), r.top.toDp(), r.right.toDp(), r.bottom.toDp()) } } }

    /** The faces' sides in the page's bar, then in the ordinary one. */
    private fun faces() = all(ViewersTags.FACE).partition { it.top < 64.dp }.let { (page, chat) -> page.map { it.left to it.right } to chat.map { it.left to it.right } }

    private fun titleSize(): Pair<androidx.compose.ui.unit.TextUnit, Boolean> {
        val out = ArrayList<TextLayoutResult>()
        val texts = rule.onAllNodes(androidx.compose.ui.test.hasText("Untitled document"), useUnmergedTree = true).fetchSemanticsNodes()
        texts.first().config.getOrNull(SemanticsActions.GetTextLayoutResult)!!.action!!(out)
        return out.first().let { it.layoutInput.style.fontSize to it.isLineEllipsized(0) }
    }

    /** The title has all the bar's room; as others come only its end gives way, and their faces are where an ordinary bar has them. */
    @Test fun onlyTheTitlesEndMovesAsFacesCome() {
        bar(plan.copy(title = "Weekend in the mountains with everyone"))
        rule.waitForIdle()
        val title = rule.node(ContentTags.TITLE).bounds
        fun rest() = listOf(ContentTags.PICTURE, ContentTags.LABEL, ContentTags.SIDEBAR, ContentTags.MORE).map { tag -> all(tag).filter { it.top < 64.dp }.map { it.left to it.top } }
        val rest = rest()
        // The bar keeps 4 after its title, and a button 4 around its picture.
        assertDp("up to the buttons", all(ContentTags.SIDEBAR).first().left - 8.dp, title.right)
        shot("title-alone")
        for ((count, width) in listOf(1 to 32, 2 to 50, 4 to 86, 5 to 104, 10 to 104, 1 to 32, 0 to 0)) {
            viewers = crowd(count)
            rule.waitForIdle()
            val now = rule.node(ContentTags.TITLE).bounds
            assertEquals("its start with $count", title.left to title.top, now.left to now.top)
            assertDp("its end with $count", title.right - width.dp, now.right)
            assertEquals("the rest of the bar with $count", rest, rest())
            val (page, chat) = faces()
            assertEquals(minOf(count, 4), page.size)
            assertEquals("faces with $count", chat, page)
            if (count == 2 || count == 10) shot("title-with-$count")
        }
    }

    /** Whoever comes while the title is edited waits until it isn't; whoever goes meanwhile goes, and the title keeps its width. */
    @Test fun aTitleBeingEditedHoldsItsWidth() {
        viewers = crowd(1)
        bar(plan.copy(title = "Weekend in the mountains with everyone"))
        rule.node(ContentTags.TITLE).performClick()
        rule.waitForIdle()
        val title = rule.node(ContentTags.TITLE).bounds
        for ((there, shown) in listOf(4 to 1, 0 to 0, 1 to 1, 10 to 1)) {
            viewers = crowd(there)
            rule.waitForIdle()
            assertEquals("with $there", title, rule.node(ContentTags.TITLE).bounds)
            assertEquals("faces of $there", shown, faces().first.size)
        }
        rule.runOnIdle { focus!!.clearFocus() }
        rule.waitForIdle()
        assertEquals(4, faces().first.size)
        assertDp("left, its end gives way", title.right - 72.dp, rule.node(ContentTags.TITLE).bounds.right)
    }

    /** What stands in for a name keeps its size too, and is cut like any title. */
    @Test fun anUntitledOnesSizeStays() {
        bar(plan.copy(title = null))
        rule.waitForIdle()
        val (size, cut) = titleSize()
        assertTrue("whole with nobody there", !cut)
        for (count in listOf(4, 10, 0)) {
            viewers = crowd(count)
            rule.waitForIdle()
            assertEquals("with $count", size, titleSize().first)
        }
    }

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
