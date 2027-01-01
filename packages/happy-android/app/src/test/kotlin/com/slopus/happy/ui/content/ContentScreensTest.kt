package com.slopus.happy.ui.content

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.tablet.MainPanelPlaceholder
import com.slopus.happy.ui.tablet.MainPanelTags
import com.slopus.happy.ui.tablet.SidebarTags
import com.slopus.happy.ui.tablet.TabletShell
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.ContentShown
import com.slopus.happy.content.FakeContentServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.artifacts.ArtifactHistoryTags
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.Message
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.conversation.AgentBubbleTags
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.documents.DocumentScreenTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.quests.QuestTags
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.CustomTheme
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemeSettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@Serializable internal data object ContentTestHome

/**
 * A server's tasks with content on screen, over a real connection
 * ([AgentSession]) to [FakeContentServer]: what someone who writes and someone
 * who only reads each get, the conversation in the sidebar, a task that turns
 * into one while it is open, its name, and what happens as access goes. With
 * `HAPPY_SHOTS_DIR` set each is also written as a picture.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ContentScreensTest {
    @get:Rule val rule = createComposeRule()
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val sharesDocuments = listOf("sharePeople", "privateDocumentShares")
    private fun agent(shares: List<String> = emptyList()) = FakeAgent(
        JsonObject(Wire.bootstrap() + buildJsonObject {
            put("health", buildJsonObject {
                put("ready", true)
                put("version", buildJsonObject { put("protocol", 30); put("daemon", "1.0") })
                put("capabilities", buildJsonObject { for (one in listOf("entityAvatars", "entityIcons", "entityCanEdit", "privateTasks", "taskDrafts") + shares) put(one, true) })
            })
            put("teammates", kotlinx.serialization.json.JsonArray(PEOPLE.map { (id, name) -> buildJsonObject { put("id", id); put("name", name) } }))
        }),
    )
    private var agent = agent()
    private var server = FakeContentServer(rest = agent)

    /** The server also shares private documents with people. */
    private fun sharing() {
        agent = agent(sharesDocuments)
        server = FakeContentServer(rest = agent)
    }
    private val files = File(context.cacheDir, "content-${System.nanoTime()}")
    private val staging = File(files, "staged")
    private lateinit var session: AgentSession
    private lateinit var nav: NavHostController
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val doc = ContentKind.Document
    private val list = ContentKind.TodoList
    private val quest = ContentKind.Quest
    private val rocket = buildJsonObject { put("kind", "emoji"); put("emoji", "🚀") }

    /** Signs in, which reads the server at once: only after a test has put on it what is there from the start. */
    private fun signIn(): Unit = runBlocking {
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { server })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val id = connections.addServer(origin, OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER), AccessToken("access-1", null), fallbackName = "acme").id
        session = AgentSession(id, connections, File(files, "catalog.json"), MutableStateFlow(true), scope, { server }, stagedFiles = staging)
    }

    @After fun tearDown() = scope.cancel()

    private fun connect() {
        signIn()
        agent.frames.trySend(Wire.hello("c0"))
        until("the server") { session.contents!!.offer.value != null && session.catalog.value.loaded && session.status.value == com.slopus.happy.agent.AgentLinkStatus.Connected }
    }

    /** What happens off the main thread shows some frames later. */
    private fun until(what: String, check: () -> Boolean) {
        val end = System.currentTimeMillis() + 15_000
        while (System.currentTimeMillis() < end) {
            org.robolectric.shadows.ShadowLooper.idleMainLooper()
            rule.waitForIdle()
            if (check()) return
            Thread.sleep(15)
        }
        throw AssertionError("never came: $what; the stack is ${if (::nav.isInitialized) stack() else null}, asked ${server.calls.takeLast(12)}")
    }

    /** Long enough for what must not happen to have happened. */
    private fun aWhile(millis: Long = 600) {
        val end = System.currentTimeMillis() + millis
        until("a while") { System.currentTimeMillis() > end }
    }

    /** On the page: the shut sidebar keeps its conversation, which is placed nowhere. */
    private fun shows(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().any { it.layoutInfo.isPlaced }
    private fun says(words: String) = rule.onAllNodesWithText(words, substring = true, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun titled(words: String) = rule.onAllNodes(hasTestTag(ContentTags.TITLE) and hasText(words), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun shot(name: String) {
        val dir = dir ?: return
        repeat(30) { rule.waitForIdle(); Thread.sleep(20); org.robolectric.shadows.ShadowLooper.idleMainLooper() }
        dir.mkdirs()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** The app's stack over the session, every conversation's page through [ContentPageEntry] as the app has it. */
    private fun host(vararg open: Any, dark: Boolean = false, custom: CustomTheme? = null, shell: Boolean = false) {
        val graph = if (shell) AppGraph(context, clientId = "android/test", defaultServerUrl = "http://127.0.0.1:1", secureStoreKeys = SoftwareKeys(), databaseName = null) else null
        val stack: @Composable () -> Unit = {
            nav = rememberNavController()
            val sheet = remember { com.slopus.happy.ui.shares.ShareSheet(null, null, null, fixedLink = { "https://acme.happybases.com/agents/a" }, fixedSession = session) }
            Window(graph) { androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.shares.LocalShareSheet provides sheet) {
                com.slopus.happy.ui.shares.ShareSheetHost(sheet)
                NavHost(nav, startDestination = if (shell) HomeRoute else ContentTestHome) {
                    composable<HomeRoute> { MainPanelPlaceholder() }
                    composable<ContentTestHome> { Text("home") }
                    composable<ConversationRoute> { entry ->
                        val route = entry.toRoute<ConversationRoute>()
                        ContentPageEntry(session, nav, entry, route) { place -> Chat(route.agentId!!, place) }
                    }
                    composable<TaskDocumentHistoryRoute> { Text("history") }
                    composable<TaskDeletedTodosRoute> { Text("deleted") }
                    composable<com.slopus.happy.ui.artifacts.TaskArtifactFileRoute> { Text("file") }
                    composable<com.slopus.happy.ui.conversation.ConversationDetailsRoute> { Text("details") }
                }
                ContentEffects(nav, session)
            } }
        }
        if (custom != null) rule.setContent { HappyTheme(custom = custom, content = stack) } else rule.setHappyContent(dark, content = stack)
        rule.waitForIdle()
        open.forEach { route -> rule.runOnIdle { nav.navigate(route) } }
    }

    /** The window: the app's shell with the server's list beside the page, or, with no [graph], the page alone. */
    @Composable
    private fun Window(graph: AppGraph?, page: @Composable () -> Unit) {
        if (graph == null) return com.slopus.happy.ui.layout.ProvideWindowLayout { page() }
        val feed = AgentFeed(loaded = true, rows = listOf<AgentFeedRow>(AgentFeedRow.Section(AgentFeedSection.Tasks)) + listOf("x" to "Offsite", "y" to "Launch plan", "z" to "Website relaunch").map { (id, title) ->
            AgentFeedRow.Conversation(id, title, ConversationKind.Task, 0, taskId = "task-$id", seed = "task-$id", ownIcon = false, icon = null, content = when (id) { "x" -> list; "y" -> doc; else -> quest })
        })
        TabletShell(graph, nav, hasHome = true, sidebar = { opener ->
            AgentHomeScreen("Acme", feed, AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))), AgentHomeActions({ id -> opener.open("conversation:$id") { nav.navigate(open(id)) } }, {}, {}, {}, {}, {}))
        }, content = page)
    }

    private fun open(id: String, message: String? = null, fresh: Boolean = false) = ConversationRoute("c", id, messageId = message, keyboard = fresh)

    private var rows = emptyList<ConversationRow>()

    /** The conversation's own screen, which keeps the words in its composer itself. */
    @Composable
    private fun Chat(agentId: String, place: com.slopus.happy.ui.conversation.ConversationPlace) = Box(Modifier.testTag("chat $agentId")) {
        if (server.talks) return@Box RealChat(agentId, place)
        ConversationScreen(
            ConversationState(created = true, loaded = true, rows = rows, agent = AgentInfo(agentId, "w1", null, "Trip", "idle", null, null, 1, 1, 0, 2)),
            ConversationScreenActions(onBack = place.onBack),
            about = place.content?.let { contentAbout(it) },
            beside = place.beside,
            bubbles = rows.isNotEmpty(),
        )
    }

    /** The one the session holds, as the app's page has it. */
    @Composable
    private fun RealChat(agentId: String, place: com.slopus.happy.ui.conversation.ConversationPlace) {
        val hold = androidx.compose.runtime.remember(agentId) { session.conversations.hold(agentId) { session.makeConversation(agentId, null) } }
        androidx.compose.runtime.DisposableEffect(hold) { onDispose { hold.release() } }
        val state by hold.conversation.state.collectAsState()
        ConversationScreen(state, ConversationScreenActions(onBack = place.onBack), about = place.content?.let { contentAbout(it) }, beside = place.beside, sent = place.sent)
    }

    private fun sidebarSays(words: String) = rule.onNode(hasTestTag(ContentTags.SIDEBAR)).assertContentDescriptionEquals(words)

    private fun stack() = nav.currentBackStack.value.mapNotNull { entry ->
        when {
            entry.destination.hasRoute<ContentTestHome>() -> "home"
            entry.destination.hasRoute<ConversationRoute>() -> entry.toRoute<ConversationRoute>().agentId
            entry.destination.hasRoute<TaskDocumentHistoryRoute>() -> "history"
            entry.destination.hasRoute<TaskDeletedTodosRoute>() -> "deleted"
            entry.destination.hasRoute<com.slopus.happy.ui.artifacts.TaskArtifactFileRoute>() -> "file"
            else -> null
        }
    }

    private fun menu(vararg offered: String) {
        rule.node(ContentTags.MORE).performClick()
        until("the menu") { shows(ContentTags.LINK) }
        val all = listOf(ContentTags.EDIT, ContentTags.LINK, ContentTags.PAST, ContentTags.DETAILS)
        assertEquals(offered.toList(), all.filter(::shows))
    }

    private fun fields() = rule.onAllNodes(hasSetTextAction(), useUnmergedTree = true).fetchSemanticsNodes().size
    private fun ticks() = rule.onAllNodes(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.ToggleableState), useUnmergedTree = true).fetchSemanticsNodes().size

    // Who gets what.

    @Test fun someoneWhoWritesEditsADocumentAndHasItsMenu() {
        server.put(doc, "a", "Launch plan")
        connect()
        host(open("a"))
        until("the document") { shows(DocumentScreenTags.TEXT) }
        assertFalse(says("View only"))
        assertFalse("on a plain page", shows(com.slopus.happy.ui.messaging.ChannelTags.WALLPAPER))
        assertFalse("published: nothing to choose any more", shows(ContentTags.PRIVACY))
        until("its picture to change") { session.entityAvatarsAvailable.value }
        menu(ContentTags.EDIT, ContentTags.LINK, ContentTags.PAST, ContentTags.DETAILS)
        rule.node(ContentTags.PAST).performClick()
        until("its history") { stack() == listOf("home", "a", "history") }
    }

    @Test fun aTodoListIsOnTheChatsWallpaper() {
        server.put(list, "l", "Groceries", owner = "u2")
        server.todos = listOf("Milk", "Bread")
        connect()
        host(open("l"))
        until("the todos") { says("Milk") }
        assertTrue(shows(com.slopus.happy.ui.messaging.ChannelTags.WALLPAPER))
        assertTrue(fields() > 0 && ticks() > 0)
    }

    @Test fun someoneWhoReadsGetsNothingToEditWithAndItTurnsLive() {
        server.put(list, "l", "Groceries", owner = "u2", writes = false)
        server.todos = listOf("Milk", "Bread")
        connect()
        host(open("l"))
        until("the todos") { says("Milk") && says("View only") }
        assertEquals("no field at all", 0, fields())
        assertEquals("nothing to tick", 0, ticks())
        menu(ContentTags.LINK, ContentTags.PAST, ContentTags.DETAILS)
        rule.node(ContentTags.LINK).performClick()
        // Given the right to write while it is open, then losing it again.
        server.change("l", writes = true)
        until("editing") { !says("View only") && fields() > 0 }
        server.change("l", writes = false)
        until("reading") { says("View only") && fields() == 0 }
    }

    /** The server refused a change though the task said they may: from then on they only read. */
    @Test fun aRefusedChangeOnlyReads() {
        server.put(list, "l", "Groceries", owner = "u2")
        server.todos = listOf("Milk")
        connect()
        host(open("l"))
        until("the todos") { says("Milk") && fields() > 0 }
        session.contents!!.refused("l")
        until("reading") { says("View only") && fields() == 0 }
        assertEquals("still theirs to read", listOf("home", "l"), stack())
    }

    /** The sidebar's button and the menu are in every bar, a writer's and a reader's, and one tap opens the conversation on the same page. */
    private fun headerHasBoth(kind: ContentKind, writes: Boolean) {
        server.put(kind, "x", "Launch plan", owner = "u2", writes = writes)
        server.todos = listOf("Milk")
        connect()
        host(open("x"))
        until("the page") { shows(if (kind == doc) DocumentScreenTags.TEXT else "todo.row.todo0") }
        assertEquals(!writes, says("View only"))
        sidebarSays("Open sidebar")
        val more = rule.node(ContentTags.MORE).bounds
        val toggle = rule.node(ContentTags.SIDEBAR).bounds
        assertTrue("side by side on screen: $toggle, $more", toggle.right <= more.left + 1.dp && more.right <= 411.dp)
        assertFalse("its conversation isn't drawn until asked for", shows("chat x"))
        rule.node(ContentTags.SIDEBAR).performClick()
        until("its conversation") { shows("chat x") }
        assertTrue("someone who only reads writes there too", shows(ConversationComposerTags.INPUT))
        assertTrue(says("Launch plan"))
        assertEquals(listOf("home", "x"), stack())
        rule.node(ConversationScreenTags.BACK).performClick()
        until("the content again") { !shows("chat x") && shows(ContentTags.SIDEBAR) }
        assertEquals(listOf("home", "x"), stack())
        sidebarSays("Open sidebar")
    }
    @Test fun aWritersDocumentHasTheSidebar() = headerHasBoth(doc, true)
    @Test fun aReadersDocumentHasTheSidebar() = headerHasBoth(doc, false)
    @Test fun aWritersListHasTheSidebar() = headerHasBoth(list, true)
    @Test fun aReadersListHasTheSidebar() = headerHasBoth(list, false)

    /** Someone whose role may write nothing on the server still sees it. */
    @Test fun aRoleThatWritesNothingHasTheSidebarToo() {
        server.granted = emptyList()
        server.put(doc, "a", "Launch plan", owner = "u2")
        connect()
        until("the role") { !session.permissions.value.canWrite }
        host(open("a"))
        until("the document") { shows(DocumentScreenTags.TEXT) && says("View only") }
        sidebarSays("Open sidebar")
    }

    @Test fun aPrivateOneHasTheLockAPrivateThreadHas() {
        server.put(doc, "a", "Launch plan", private = true)
        connect()
        host(open("a"))
        until("the lock") { shows(ContentTags.LOCK) }
        assertFalse(shows(ContentTags.PRIVACY))
    }

    private val shareTags = com.slopus.happy.ui.shares.SharePeopleTags

    private fun offers(vararg offered: String) {
        rule.node(ContentTags.MORE).performClick()
        until("the menu") { shows(ContentTags.DETAILS) }
        assertEquals(offered.toList(), listOf(ContentTags.SHARE, ContentTags.LINK).filter(::shows))
    }

    /** Share on a private document gives people the document: its header then says they have it, and nothing is written or sent. */
    @Test fun aPrivateDocumentIsSharedWithPeopleFromItsMenu() {
        sharing()
        server.put(doc, "a", "Launch plan", private = true)
        connect()
        host(open("a"))
        until("the lock") { shows(ContentTags.LOCK) && session.privateDocumentSharesAvailable.value }
        offers(ContentTags.SHARE)
        shot("share-document-menu")
        rule.node(ContentTags.SHARE).performClick()
        until("who has it") { shows(shareTags.has(Wire.USER)) }
        rule.node(com.slopus.happy.ui.shares.ShareSheetTags.COPY).assertDoesNotExist()
        rule.node(shareTags.pick("u2")).performClick()
        rule.node(shareTags.SHARE).performClick()
        until("shared") { shows(ContentTags.SHARED) && !shows(shareTags.SHARE) }
        assertFalse(shows(ContentTags.LOCK))
        assertEquals(listOf("task:task-a", "u2"), server.bodies.last { "userIds" in it }.let { listOf(it["item"].str, it["userIds"].arr!!.single().str) })
        assertTrue("${server.calls}", server.calls.none { "/messages" in it || "/dm" in it })
        shot("document-shared")
        // Taken out again, it is theirs alone.
        offers(ContentTags.SHARE)
        rule.node(ContentTags.SHARE).performClick()
        until("who has it") { shows(shareTags.remove("u2")) }
        rule.node(shareTags.remove("u2")).performClick()
        until("alone") { shows(ContentTags.LOCK) && !shows(shareTags.has("u2")) }
    }

    /** Without the server's share a private document has neither Share nor a link; an open one keeps its link. */
    @Test fun aPrivateDocumentTheServerCantShareOffersNone() {
        server.put(doc, "a", "Launch plan", private = true)
        connect()
        host(open("a"))
        until("the lock") { shows(ContentTags.LOCK) }
        offers()
    }

    /** Someone it was shared with reads it as shared, and shares it no further. */
    @Test fun someoneItWasSharedWithCantShareIt() {
        sharing()
        server.put(doc, "a", "Launch plan", owner = "u2", private = true, sharedWith = listOf(Wire.USER))
        connect()
        host(open("a"))
        until("the document") { shows(ContentTags.SHARED) && session.privateDocumentSharesAvailable.value }
        offers()
    }

    @Test fun aSharedDocumentKeepsItsLink() {
        sharing()
        server.put(doc, "a", "Launch plan")
        connect()
        host(open("a"))
        until("the document") { shows(DocumentScreenTags.TEXT) && session.privateDocumentSharesAvailable.value }
        offers(ContentTags.LINK)
    }

    /** Its first empty line is this phone's own until something is typed in it: any write would publish a draft to the team. */
    private fun openingWritesNothing(writes: Boolean) {
        server.emptyDocuments = true
        server.put(doc, "a", owner = if (writes) "u1" else "u2", writes = writes, draft = writes)
        connect()
        host(open("a", fresh = writes))
        until("the document") { shows(DocumentScreenTags.TEXT) && says(if (writes) "Saved" else "View only") }
        aWhile(1_000)
        assertEquals("nothing to send", 0, session.ownDocuments.document("a").kept)
        assertTrue("${server.calls}", server.calls.none { it.endsWith("/updates") })
        assertTrue(session.unsavedEdits.edits.value.isEmpty())
        if (writes) assertTrue("still a draft", shows(ContentTags.PRIVACY))
    }
    @Test fun openingANewDocumentWritesNothing() = openingWritesNothing(writes = true)
    @Test fun readingAnEmptyDocumentWritesNothing() = openingWritesNothing(writes = false)

    // What opens it.

    /** A notification or a link to a message in its conversation: the document, its sidebar open there. */
    @Test fun aLinkToAMessageOpensTheSidebarOverTheDocument() {
        server.put(doc, "a", "Launch plan", owner = "u2", writes = false)
        connect()
        host(open("a", message = "m1"))
        until("the conversation") { shows("chat a") }
        assertEquals(listOf("home", "a"), stack())
        rule.node(ConversationScreenTags.BACK).performClick()
        until("the document") { stack() == listOf("home", "a") && shows(DocumentScreenTags.TEXT) && !shows("chat a") }
    }

    /** One this phone never met is read first, and never flashes its conversation. */
    @Test fun oneThisPhoneNeverMetIsReadFirst() {
        connect()
        server.put(list, "l", "Groceries", owner = "u2", member = false)
        server.todos = listOf("Milk")
        val answer = CompletableDeferred<Unit>()
        server.slow = answer
        host(open("l"))
        until("asked") { "GET /v0/agents/l" in server.calls }
        assertFalse(shows("chat l"))
        server.slow = null
        answer.complete(Unit)
        until("the list") { says("Milk") }
        assertFalse(shows("chat l"))
    }

    @Test @Config(qualifiers = TABLET) fun onATabletALinkToAMessageOpensItBeside() {
        server.put(list, "l", "Groceries", owner = "u2")
        server.todos = listOf("Milk")
        connect()
        host(open("l", message = "m1"))
        until("both") { shows("chat l") && says("Milk") }
        sidebarSays("Close sidebar")
        rule.node(ContentTags.SIDEBAR).performClick()
        until("shut") { !shows("chat l") }
        aWhile()
        assertFalse("and it stays so", shows("chat l"))
    }

    /** One that can't be read, an ordinary one, and one whose kind or format this app doesn't know, open as their conversation. */
    @Test fun whatThisAppHasNoPageForOpensItsConversation() {
        server.put(null, "plain", "Trip")
        server.put(null, "keynote", "Pitch", wire = "keynote" to 1)
        server.put(null, "newer", "Plan", wire = "document" to 2)
        connect()
        host()
        for (id in listOf("plain", "keynote", "newer", "gone")) {
            rule.runOnIdle { nav.navigate(open(id)) }
            until("$id's conversation") { shows("chat $id") }
            assertFalse(id, shows(ContentTags.SIDEBAR) || shows(ContentTags.SIDEBAR_COLUMN))
        }
        aWhile()
        assertTrue("nothing asked of its content: ${server.calls}", server.calls.none { "/documents/" in it || "/todo-lists/" in it })
    }

    /** Off, one that has content is the plain task it is, also while it is open. */
    @Test fun turnedOffItIsItsConversation() {
        server.put(doc, "a", "Launch plan")
        connect()
        host(open("a"))
        until("the document") { shows(DocumentScreenTags.TEXT) }
        server.flags = emptyList()
        // The server's settings changed: everything is read again.
        agent.frames.trySend(Wire.hello("c5", gap = true))
        until("its conversation") { shows("chat a") && !shows(DocumentScreenTags.TEXT) }
        assertEquals(listOf("home", "a"), stack())
        assertTrue(session.contents!!.lost.value.isEmpty())
    }

    // A task that turns into one.

    /** While its conversation is open, its task gets content: the same page, the conversation in the sidebar, open, and the words waiting in it still there. */
    private fun turns(beside: Boolean) {
        server.put(null, "t", "Trip")
        server.todos = listOf("Passport")
        connect()
        host(open("t"))
        until("the conversation") { shows("chat t") }
        rule.node(ConversationComposerTags.INPUT).performTextInput("Add sun cream")
        rule.waitForIdle()
        val at = rule.node(ConversationComposerTags.INPUT).bounds
        server.become("t", list)
        until("it turned") { shows(ContentTags.SIDEBAR_COLUMN) && (!beside || says("Passport")) }
        assertEquals("the same page", listOf("home", "t"), stack())
        assertTrue("open", shows("chat t"))
        rule.node(ConversationComposerTags.INPUT).assertTextContains("Add sun cream").assertIsFocused()
        if (beside) {
            sidebarSays("Close sidebar")
            shot("turned-tablet")
            rule.node(ContentTags.SIDEBAR).performClick()
        } else {
            assertEquals("nothing moved under their finger", at, rule.node(ConversationComposerTags.INPUT).bounds)
            shot("turned-phone")
            rule.node(ConversationScreenTags.BACK).performClick()
        }
        until("the list") { !shows("chat t") && says("Passport") }
        rule.node(ContentTags.SIDEBAR).performClick()
        until("the conversation again") { shows("chat t") }
        rule.node(ConversationComposerTags.INPUT).assertTextContains("Add sun cream")
    }
    @Test fun aTaskThatBecomesAListKeepsWhatWasTyped() = turns(beside = false)
    @Test @Config(qualifiers = TABLET) fun aTaskThatBecomesAListOnATabletKeepsWhatWasTyped() = turns(beside = true)

    /** Its chat is laid out as any other: every bubble where the same conversation had it as an ordinary task's, on the composer's edges. */
    private fun linesUp(beside: Boolean) {
        val long = "The login page loops back to itself after sign-in, so nobody gets past it. Can you find out why it does that, and write it down here?"
        rows = listOf(
            Message("m1", "user", 1_000, listOf(Block.Text(long))),
            Message("m2", "agent", 2_000, listOf(Block.Text(long), Block.ToolCall("c1", "exec_command", "completed", Presentation.Command("grep -rn redirect sources/auth", null)))),
        ).flatMap { ConversationRowBuilder.build(it, "t", null, false) }.asReversed()
        server.put(null, "t", "Trip")
        connect()
        host(open("t"))
        val tags = listOf(ConversationComposerTags.PILL, MessageTags.USER_BUBBLE, AgentBubbleTags.WORDS, AgentBubbleTags.WORK)
        until("the conversation") { tags.all(::shows) }
        val ordinary = tags.map { rule.node(it).bounds }
        server.become("t", doc)
        until("it turned") { shows(ContentTags.SIDEBAR_COLUMN) && (!beside || shows(DocumentScreenTags.TEXT)) }
        val (pill, own, words, work) = tags.map { rule.node(it).bounds }
        if (!beside) assertEquals("where they were", ordinary, listOf(pill, own, words, work))
        assertDp("the agent's words", pill.left, words.left)
        assertDp("its work", pill.left, work.left)
        assertDp("the reader's own", pill.right, own.right)
        assertTrue("words stop short of the far side", words.right <= pill.right - 24.dp + 0.5.dp && own.left >= pill.left + 24.dp - 0.5.dp)
        shot(if (beside) "chat-edges-tablet" else "chat-edges-phone")
    }
    @Test fun itsChatLinesUpWithItsComposer() = linesUp(beside = false)
    @Test @Config(qualifiers = TABLET) fun itsChatLinesUpWithItsComposerOnATablet() = linesUp(beside = true)

    // A quest.

    private fun questsAlone() { server.flags = listOf(quest.flag) }
    private fun askedNoContent() = assertTrue("${server.calls}", server.calls.none { "/documents" in it || "/todo-lists" in it || "/quests/" in it })

    /** With documents off, a quest is its picture, name and owner with its chat beside it, named from its bar, and nothing is asked of any content. */
    @Test fun aQuestIsItsNameAndOwnerWithItsChatAlsoWithDocumentsOff() {
        questsAlone()
        server.put(quest, "q", "Website relaunch", owner = "u2", avatar = rocket)
        server.put(doc, "a", "Launch plan")
        connect()
        host(open("q"))
        until("the quest") { shows(QuestTags.NAME) && says("Owned by Ada Lovelace") }
        assertTrue(shows(QuestTags.MARK) && titled("Website relaunch"))
        assertFalse(shows(ContentTags.PRIVACY) || says("View only"))
        until("its picture to change") { session.entityAvatarsAvailable.value }
        menu(ContentTags.EDIT, ContentTags.LINK, ContentTags.DETAILS)
        rule.node(ContentTags.LINK).performClick()
        rule.node(ContentTags.SIDEBAR).performClick()
        until("its chat") { shows("chat q") && says("Ask about this quest.") }
        rule.node(ConversationScreenTags.BACK).performClick()
        until("the quest again") { !shows("chat q") }
        rule.node(ContentTags.TITLE).performTextReplacement("Relaunch")
        rule.node(ContentTags.TITLE).performImeAction()
        until("renamed") { server.titleOf("q") == "Relaunch" && says("Relaunch") }
        assertTrue("by its task", "PATCH /v0/tasks/task-q" in server.calls)
        server.change("q", title = "Relaunch 2", writes = false)
        until("reading") { says("View only") && says("Relaunch 2") && rule.onAllNodes(hasTestTag(ContentTags.TITLE) and hasSetTextAction(), useUnmergedTree = true).fetchSemanticsNodes().isEmpty() }
        // A document is the plain task it is.
        rule.runOnIdle { nav.navigate(open("a")) }
        until("its conversation") { shows("chat a") }
        assertFalse(shows(ContentTags.SIDEBAR))
        askedNoContent()
    }

    /** Someone who isn't in it, and whose phone doesn't have it, opens the same page. */
    @Test fun aQuestThePersonIsNotInIsReadAsItOpens() {
        questsAlone()
        server.sidebar = true
        server.put(quest, "q", "Website relaunch", owner = "u2", member = false)
        connect()
        assertFalse("q" in session.catalog.value.agents)
        host(open("q"))
        until("the quest") { shows(QuestTags.NAME) && says("Owned by Ada Lovelace") }
        rule.node(ContentTags.SIDEBAR).performClick()
        until("its chat") { shows("chat q") }
        assertEquals(listOf("home", "q"), stack())
        askedNoContent()
    }

    @Test fun withQuestsOffOneIsItsConversation() {
        server.put(quest, "q", "Website relaunch")
        connect()
        host(open("q"))
        until("its conversation") { shows("chat q") }
        assertFalse(shows(ContentTags.SIDEBAR) || shows(QuestTags.NAME))
    }

    /** An open chat turns into a quest where it is, whichever of its events comes, or comes first: the words waiting and the place in the history stay. */
    private fun turnsIntoAQuest(by: List<String>, beside: Boolean = false) {
        questsAlone()
        rows = (1..40).flatMap { ConversationRowBuilder.build(Message("m$it", if (it % 2 == 0) "agent" else "user", it * 1_000L, listOf(Block.Text("Line $it of the plan"))), "t", null, false) }.asReversed()
        server.put(null, "t", "Trip")
        connect()
        until("the list read") { session.quests!!.quests.value != null }
        host(open("t"))
        until("the conversation") { shows("chat t") && says("Line 40 ") }
        rule.onNode(hasTestTag(ConversationScreenTags.LIST), useUnmergedTree = true).performTouchInput { swipeDown(startY = top + 200f, endY = bottom - 200f) }
        rule.node(ConversationComposerTags.INPUT).performTextInput("Add sun cream")
        rule.waitForIdle()
        fun lines() = (1..40).filter { line -> rule.onAllNodesWithText("Line $line of the plan", useUnmergedTree = true).fetchSemanticsNodes().any { it.layoutInfo.isPlaced && it.boundsInRoot.height > 0 } }
        val before = lines()
        assertFalse("scrolled back: $before", 40 in before)
        server.become("t", quest, by)
        until("it turned") { shows(ContentTags.SIDEBAR_COLUMN) && (!beside || shows(QuestTags.NAME)) }
        assertEquals("the same page", listOf("home", "t"), stack())
        rule.node(ConversationComposerTags.INPUT).assertTextContains("Add sun cream").assertIsFocused()
        if (!beside) assertEquals("where they were", before, lines()) else assertFalse("not at its end", 40 in lines())
        shot(if (beside) "quest-turned-tablet" else "quest-turned-phone")
        rule.node(if (beside) ContentTags.SIDEBAR else ConversationScreenTags.BACK).performClick()
        until("the quest") { !shows("chat t") && shows(QuestTags.NAME) }
        askedNoContent()
    }
    @Test fun aChatTurnsIntoAQuestInPlace() = turnsIntoAQuest(listOf("task", "agent", "quests"))
    @Test @Config(qualifiers = TABLET) fun aChatTurnsIntoAQuestInPlaceOnATablet() = turnsIntoAQuest(listOf("quests", "agent", "task"), beside = true)
    @Test fun itsTasksEventAloneTurnsIt() = turnsIntoAQuest(listOf("task"))
    @Test fun itsAgentsEventAloneTurnsIt() = turnsIntoAQuest(listOf("agent"))
    @Test fun theListsEventAloneTurnsIt() = turnsIntoAQuest(listOf("quests"))

    /** Made private by its owner: it closes for who may not read it, whether its task says so or only the list, which no longer has it. */
    private fun privateClosesAQuest(listed: Boolean) {
        questsAlone()
        server.put(quest, "q", "Website relaunch", owner = "u2")
        server.put(quest, "p", "Harbour", owner = "u2")
        connect()
        until("the list") { session.quests!!.quests.value?.map { it.id } == listOf("p", "q") }
        host(open("q"))
        until("the quest") { shows(QuestTags.NAME) }
        server.change("q", private = true, listed = listed)
        until("it closed") { stack() == listOf("home") && says("“Website relaunch” is no longer available") }
        assertFalse("q" in session.catalog.value.agents)
        if (!listed) server.tell("quests.changed", JsonObject(emptyMap()))
        until("off the list") { session.quests!!.quests.value?.map { it.id } == listOf("p") }
    }
    @Test fun aQuestMadePrivateCloses() = privateClosesAQuest(listed = false)
    @Test fun aQuestOnlyTheListSaysIsGoneCloses() = privateClosesAQuest(listed = true)

    // Artifacts.

    private val artifact = ContentKind.Artifact
    private fun md(text: String) = FakeContentServer.Version("markdown", "index.md" to text.toByteArray(), "notes.md" to "# Notes".toByteArray())
    private fun artifactsAlone() { server.flags = listOf(artifact.flag) }

    /** With its flag alone on, the artifact is its task's page: the task's name, controls and conversation, its versions in the menu, live, and nothing of the catalog's. */
    @Test fun anArtifactIsItsTasksPageAndLive() {
        artifactsAlone()
        server.put(artifact, "p", "Launch plan", owner = "u2", writes = false)
        server.publish("p", md("# First draft"))
        connect()
        host(open("p"))
        until("the artifact") { says("First draft") && says("View only") }
        assertTrue(titled("Launch plan"))
        assertFalse("the version's own title is no name", says("Not the task"))
        assertFalse("one version has no history", rule.run { menu(ContentTags.LINK, ContentTags.DETAILS); shows(ArtifactHistoryTags.ACTION) })
        assertTrue(shows(com.slopus.happy.ui.artifacts.ArtifactFilesTags.ACTION))
        for (tag in listOf(com.slopus.happy.ui.artifacts.ArtifactTags.DELETE, com.slopus.happy.ui.artifacts.ArtifactTags.COPY_LINK, com.slopus.happy.ui.artifacts.ArtifactMenuTags.SHARE, com.slopus.happy.ui.browser.BrowserTags.RELOAD)) assertFalse(tag, shows(tag))
        rule.node(ContentTags.LINK).performClick()
        shot("artifact-markdown")

        server.publish("p", md("# Second draft"))
        until("the new version, by itself") { says("Second draft") && !says("First draft") }
        menu(ContentTags.LINK, ContentTags.DETAILS)
        rule.node(ArtifactHistoryTags.ACTION).performClick()
        until("its versions") { rule.onAllNodes(hasTestTag(ArtifactHistoryTags.ROW), useUnmergedTree = true).fetchSemanticsNodes().size == 2 }
        rule.onAllNodes(hasTestTag(ArtifactHistoryTags.ROW), useUnmergedTree = true)[1].performClick()
        until("the older one") { says("First draft") && shows(ArtifactHistoryTags.BANNER) }
        server.publish("p", md("# Third draft"))
        aWhile()
        assertTrue("it stays", says("First draft"))
        rule.node(ArtifactHistoryTags.LATEST).performClick()
        until("the latest") { says("Third draft") && !shows(ArtifactHistoryTags.BANNER) }
        assertEquals(listOf("home", "p"), stack())
        assertTrue("${server.calls}", server.calls.none { "/v0/artifacts" in it })
    }

    @Test fun itsFlagOffAnArtifactIsAConversation() {
        server.flags = listOf(doc.flag, quest.flag)
        server.put(artifact, "p", "Launch plan")
        server.publish("p", md("# First draft"))
        connect()
        host(open("p"))
        until("its conversation") { shows("chat p") }
        assertFalse(shows(ContentTags.SIDEBAR) || server.calls.any { "/task-artifacts" in it })
    }

    /** A type made after this app leaves the page to the conversation, until a version it knows comes. */
    @Test fun anArtifactOfAnUnknownTypeIsItsConversation() {
        artifactsAlone()
        server.put(artifact, "p", "Hologram")
        server.publish("p", FakeContentServer.Version("hologram", "index.holo" to ByteArray(3)))
        connect()
        host(open("p"))
        until("its conversation") { shows("chat p") && !shows(ContentTags.SIDEBAR) }
        aWhile()
        assertTrue("and it stays", shows("chat p") && !shows(ContentTags.SIDEBAR))
        server.publish("p", md("# Known after all"))
        until("the artifact") { shows(ContentTags.SIDEBAR_COLUMN) }
        rule.node(ConversationScreenTags.BACK).performClick()
        until("its page") { says("Known after all") }
    }

    /** An open chat turns into an artifact where it is, its unsent words kept. */
    private fun turnsIntoAnArtifact(by: List<String>, beside: Boolean = false) {
        artifactsAlone()
        server.put(null, "t", "Trip")
        connect()
        host(open("t"))
        until("the conversation") { shows("chat t") }
        rule.node(ConversationComposerTags.INPUT).performTextInput("Add sun cream")
        server.publish("t", md("# Packing list"))
        server.become("t", artifact, by)
        until("it turned") { shows(ContentTags.SIDEBAR_COLUMN) && (!beside || says("Packing list")) }
        assertEquals("the same page", listOf("home", "t"), stack())
        rule.node(ConversationComposerTags.INPUT).assertTextContains("Add sun cream").assertIsFocused()
        shot(if (beside) "artifact-turned-tablet" else "artifact-turned-phone")
        rule.node(if (beside) ContentTags.SIDEBAR else ConversationScreenTags.BACK).performClick()
        until("the artifact") { !shows("chat t") && says("Packing list") }
    }
    @Test fun aChatTurnsIntoAnArtifactInPlace() = turnsIntoAnArtifact(listOf("task", "agent"))
    @Test @Config(qualifiers = TABLET) fun aChatTurnsIntoAnArtifactInPlaceOnATablet() = turnsIntoAnArtifact(listOf("agent"), beside = true)

    private fun card() = FakeContentServer.Version(
        "gen_ui", "index.genui.json" to "{}".toByteArray(), ".genui/render.json" to File("src/debug/assets/genui/fixtures/01-stats.json").readBytes(),
    )
    private val button = hasText("Compare to Q2") and hasClickAction() and !hasAnyAncestor(hasTestTag("chat p"))
    private fun inChat() = rule.onAllNodes(hasText("Compare to Q2", substring = true) and hasAnyAncestor(hasTestTag("chat p")), useUnmergedTree = true).fetchSemanticsNodes().count { it.layoutInfo.isPlaced }
    private fun said() = server.sent.map { it["text"] }

    private fun cardOnScreen(writes: Boolean) {
        artifactsAlone()
        server.talks = true
        server.put(artifact, "p", "Third quarter", owner = "u2", writes = writes)
        server.publish("p", card())
        connect()
        host(open("p"))
        until("the card") { rule.onAllNodes(button).fetchSemanticsNodes().isNotEmpty() }
    }

    /** A button of its card speaks as one in the chat does: once for each tap, under an ID that a lost answer's retry keeps, and the conversation comes to show it. */
    private fun aButtonSpeaks(beside: Boolean) {
        cardOnScreen(writes = true)
        assertFalse(shows("chat p"))
        server.losesSends = 1
        rule.onNode(button).assertIsEnabled().performClick()
        until("the conversation, with its words") { shows("chat p") && inChat() == 1 }
        if (beside) assertTrue("the card stays beside it", rule.onNode(button).bounds.right <= rule.node("chat p").bounds.left)
        until("its retry") { server.sent.size == 2 }
        aWhile()
        val text = JsonPrimitive("Compare to Q2")
        assertEquals(listOf(text, text), said())
        assertEquals("one message", 1, server.sent.map { it["id"] }.distinct().size)
        assertEquals(1, inChat())
        assertEquals("on the same page", listOf("home", "p"), stack())
        shot(if (beside) "artifact-button-tablet" else "artifact-button-phone")
        if (beside) return
        rule.node(ConversationScreenTags.BACK).performClick()
        until("the card again") { !shows("chat p") }
        rule.onNode(button).performClick()
        until("a second message") { shows("chat p") && server.sent.map { it["id"] }.distinct().size == 2 && inChat() == 2 }
    }
    @Test fun aButtonOfItsCardSpeaksInItsConversation() = aButtonSpeaks(beside = false)
    @Test @Config(qualifiers = TABLET) fun aButtonOfItsCardSpeaksInTheConversationBesideIt() = aButtonSpeaks(beside = true)

    /** Offline its words wait in the conversation, and go once when the server is there again. */
    @Test fun aButtonTappedOfflineIsSentOnceLater() {
        cardOnScreen(writes = true)
        rule.node(ContentTags.SIDEBAR).performClick()
        until("its conversation, read") { shows("chat p") && session.conversations.peek("p")?.state?.value?.synced == true }
        rule.node(ConversationScreenTags.BACK).performClick()
        until("the card again") { !shows("chat p") }
        server.offline = true
        rule.onNode(button).performClick()
        until("its words, waiting") { inChat() == 1 }
        assertEquals(emptyList<Any>(), said())
        server.offline = false
        until("it went") { server.sent.isNotEmpty() }
        aWhile()
        assertEquals(1, server.sent.map { it["id"] }.distinct().size)
        assertEquals(1, inChat())
    }

    /** Its conversation opens with the tap, so nothing goes before it knows the model its agent runs on; then it goes, the page left or not. */
    private fun waitsForItsConversation(leaves: Boolean) {
        cardOnScreen(writes = true)
        val read = CompletableDeferred<Unit>()
        server.slow = read
        rule.onNode(button).performClick()
        until("its conversation") { shows("chat p") }
        aWhile()
        assertEquals("not before it is read", 0, server.sent.size + inChat())
        if (leaves) {
            rule.runOnIdle { nav.popBackStack() }
            until("the page before") { stack() == listOf("home") }
        }
        server.slow = null
        read.complete(Unit)
        until("it went") { server.sent.isNotEmpty() }
        aWhile()
        assertEquals(listOf("openai/gpt-5.6-sol"), server.sent.map { (it["mode"] as JsonObject)["modelId"].let { id -> (id as JsonPrimitive).content } })
    }
    @Test fun aButtonWaitsForItsConversationsModel() = waitsForItsConversation(leaves = false)
    @Test fun aButtonsWordsGoThoughThePageIsLeft() = waitsForItsConversation(leaves = true)

    /** Written by an agent of another task, which nobody here may be able to see: nothing asks for that one or names it, and what is done on it is this task's. */
    @Test fun aVersionAnotherTasksAgentWroteIsThisTasks() {
        artifactsAlone()
        server.talks = true
        server.put(artifact, "p", "Third quarter", owner = "u2")
        server.publish("p", card().by("stranger"))
        connect()
        host(open("p"))
        until("the card") { rule.onAllNodes(button).fetchSemanticsNodes().isNotEmpty() }
        server.publish("p", card().by("stranger"))
        until("its history") { server.calls.count { it.endsWith("/versions/latest") } > 1 }
        until("the menu has it") { runCatching { rule.node(ContentTags.MORE).performClick() }; shows(ArtifactHistoryTags.ACTION) }
        rule.node(ArtifactHistoryTags.ACTION).performClick()
        until("its versions, each with its time") { rule.onAllNodes(hasTestTag(ArtifactHistoryTags.ROW), useUnmergedTree = true).fetchSemanticsNodes().size == 2 }
        shot("artifact-history-another-agent")
        assertFalse(says("stranger") || says("null"))
        rule.onAllNodes(hasTestTag(ArtifactHistoryTags.ROW), useUnmergedTree = true)[0].performClick()
        until("the card again") { !shows(ArtifactHistoryTags.SHEET) }
        rule.onNode(button).assertIsEnabled().performClick()
        until("said in this task's chat") { shows("chat p") && inChat() == 1 }
        assertTrue("${server.calls} ${agent.calls}", (server.calls + agent.calls).none { "stranger" in it })
    }

    /** Who only reads has the button, off, and it turns on and off with their right to write. */
    @Test fun aReadersButtonIsOff() {
        cardOnScreen(writes = false)
        rule.onNode(button).assertIsNotEnabled().performClick()
        aWhile()
        assertFalse(shows("chat p"))
        assertEquals(emptyList<Any>(), said())
        fun on() = rule.onAllNodes(button and isEnabled()).fetchSemanticsNodes().isNotEmpty()
        server.change("p", writes = true)
        until("on") { on() }
        server.change("p", writes = false)
        until("off") { !on() }
    }

    /** A policy says nothing of what it takes: the page's streams end, and the snapshot read again finds it gone. */
    @Test fun anArtifactAPolicyTakesCloses() {
        artifactsAlone()
        server.put(artifact, "p", "Launch plan", owner = "u2")
        server.publish("p", md("# First draft"))
        connect()
        host(open("p"))
        until("the artifact") { says("First draft") }
        server.hide("p")
        server.tell("policies.changed", JsonObject(emptyMap()))
        until("it closed") { stack() == listOf("home") && says("“Launch plan” is no longer available") }
        assertFalse("p" in session.catalog.value.agents)
    }

    /** Lost, it closes with the page of a file of it, and what was staged of it for other apps goes; a catalog artifact's of the same ID stays. */
    @Test fun aLostArtifactClosesAndLeavesNothing() {
        artifactsAlone()
        server.put(artifact, "p", "Launch plan", owner = "u2")
        server.publish("p", md("# First draft"))
        connect()
        host(open("p"), com.slopus.happy.ui.artifacts.TaskArtifactFileRoute("c", "p", 1, "notes.md"))
        until("a file of it") { stack() == listOf("home", "p", "file") }
        val staged = listOf("task-artifact-p-1", "task-artifact-pq-1", "artifact-p-1").map { File(staging, it).apply { mkdirs(); File(this, "a.md").writeText("x") } }
        server.change("p", private = true)
        until("it closed") { stack() == listOf("home") && says("“Launch plan” is no longer available") }
        until("nothing of it is left") { staged.map(File::exists) == listOf(false, true, true) }
        assertFalse("p" in session.catalog.value.agents)
    }

    // The sidebar.

    /** On a tablet it is a column at the end, both at once; the same icon shuts it, and losing the document closes both. */
    @Test @Config(qualifiers = TABLET) fun onATabletTheSidebarIsBesideTheContent() {
        server.put(doc, "a", "Launch plan", owner = "u2")
        connect()
        host(open("a"))
        until("the document") { shows(DocumentScreenTags.TEXT) }
        sidebarSays("Open sidebar")
        rule.node(ContentTags.SIDEBAR).performClick()
        until("the sidebar") { shows("chat a") }
        sidebarSays("Close sidebar")
        val column = rule.node(ContentTags.SIDEBAR_COLUMN).bounds
        assertDp("as wide as the other one", 360, rule.node("chat a").bounds.width)
        assertDp("at the end", 1280, column.right)
        assertTrue("the document beside it, not under", rule.node(DocumentScreenTags.TEXT).bounds.right <= column.left)
        assertEquals("one back, the document's", 1, rule.onAllNodes(hasTestTag(ConversationScreenTags.BACK), useUnmergedTree = true).fetchSemanticsNodes().size)
        shot("tablet-sidebar")
        rule.node(ContentTags.SIDEBAR).performClick()
        until("shut") { !shows(ContentTags.SIDEBAR_COLUMN) }
        sidebarSays("Open sidebar")
        rule.node(ContentTags.SIDEBAR).performClick()
        until("open again") { shows(ContentTags.SIDEBAR_COLUMN) }
        server.change("a", writes = false)
        until("reading") { says("View only") }
        assertTrue("from writing to reading it stays", shows("chat a"))
        server.change("a", private = true)
        until("it closed") { stack() == listOf("home") && !shows(ContentTags.SIDEBAR_COLUMN) && says("“Launch plan” is no longer available") }
    }

    // Its name.

    /** One just made has its title taken up: typing replaces the placeholder, Done saves it. */
    @Test fun aNewOnesTitleIsTypedAtOnce() {
        server.put(doc, "a", draft = true)
        connect()
        host(open("a", fresh = true))
        until("the title") { shows(ContentTags.TITLE) && says("Untitled document") }
        rule.node(ContentTags.TITLE).assertIsFocused()
        rule.node(ContentTags.TITLE).performTextInput("Launch plan")
        rule.node(ContentTags.TITLE).performImeAction()
        until("saved") { server.titleOf("a") == "Launch plan" }
        // Nothing typed is no title: the one it had comes back.
        rule.node(ContentTags.TITLE).performClick()
        rule.node(ContentTags.TITLE).performTextReplacement(" ")
        rule.node(ContentTags.TITLE).performImeAction()
        until("put back") { titled("Launch plan") }
        assertEquals(1, server.calls.count { it.startsWith("PATCH") })
    }

    /** A new list's title keeps the focus the list would take for its own typing. */
    @Test fun aNewListsTitleIsTypedAtOnceToo() {
        server.put(list, "l", draft = true)
        connect()
        host(open("l", fresh = true))
        until("the list") { shows("todo.rows") && shows(ContentTags.TITLE) }
        repeat(5) { rule.waitForIdle() }
        rule.node(ContentTags.TITLE).assertIsFocused()
        rule.node(ContentTags.TITLE).performTextInput("Groceries")
        rule.node(ContentTags.TITLE).performImeAction()
        until("saved") { server.titleOf("l") == "Groceries" }
    }

    /** Never named by what stands in for a name, however the field is left. */
    @Test fun leavingAnEmptyTitleNamesNothing() {
        server.put(doc, "a", draft = true)
        connect()
        host(open("a", fresh = true))
        until("the title") { says("Untitled document") }
        rule.node(ContentTags.TITLE).assertIsFocused().performImeAction()
        rule.node(ContentTags.TITLE).performClick()
        rule.node(ContentTags.TITLE).performTextInput("L")
        rule.node(ContentTags.TITLE).performTextReplacement("")
        rule.node(ContentTags.TITLE).performImeAction()
        rule.runOnIdle { nav.popBackStack() }
        aWhile()
        assertEquals(emptyList<String>(), server.calls.filter { it.startsWith("PATCH") })
        assertEquals(null, server.titleOf("a"))
    }

    /** Named by the server while the title has the cursor and nothing typed: the name comes in, the cursor and what is on screen stay. */
    @Test fun theNameItIsGivenComesInUnderTheCursor() {
        server.put(doc, "a", draft = true)
        connect()
        host(open("a", fresh = true))
        until("the title") { says("Untitled document") }
        // Its save state comes under the title as it is read.
        until("read") { shows(DocumentScreenTags.TEXT) && shows(ContentTags.LABEL) }
        rule.node(ContentTags.TITLE).assertIsFocused()
        val at = rule.node(ContentTags.TITLE).bounds
        server.change("a", title = "Launch plan")
        until("its name") { titled("Launch plan") && !says("Untitled document") }
        rule.node(ContentTags.TITLE).assertIsFocused()
        assertEquals(at, rule.node(ContentTags.TITLE).bounds)
        rule.node(ContentTags.TITLE).performImeAction()
        aWhile()
        assertTrue("not sent back as theirs", server.calls.none { it.startsWith("PATCH") })
    }

    /** Named by the server while they type: theirs stays, and is what is saved. */
    @Test fun whatTheyTypedWinsOverTheNameItIsGiven() {
        server.put(doc, "a", draft = true)
        connect()
        host(open("a", fresh = true))
        until("the title") { says("Untitled document") }
        rule.node(ContentTags.TITLE).performTextInput("Road")
        server.change("a", title = "Launch plan")
        until("the server's") { session.catalog.value.tasks["task-a"].toString().contains("Launch plan") }
        aWhile()
        assertTrue(titled("Road"))
        rule.node(ContentTags.TITLE).assertIsFocused().performTextInput("map")
        rule.node(ContentTags.TITLE).performImeAction()
        until("saved") { server.titleOf("a") == "Roadmap" }
        until("shown") { titled("Roadmap") }
    }

    /** The page may close as they type: what they typed is saved all the same, and one refused is said wherever they are. */
    @Test fun aTitleOutlivesItsPageAndARefusalIsSaid() {
        server.put(doc, "a", "Launch plan")
        connect()
        host(open("a"))
        until("the title") { titled("Launch plan") }
        rule.node(ContentTags.TITLE).performClick()
        rule.node(ContentTags.TITLE).performTextReplacement("Roadmap")
        rule.runOnIdle { nav.popBackStack() }
        until("saved") { server.titleOf("a") == "Roadmap" }
        server.refuses = true
        rule.runOnIdle { nav.navigate(open("a")) }
        until("the title again") { titled("Roadmap") }
        rule.node(ContentTags.TITLE).performClick()
        rule.node(ContentTags.TITLE).performTextReplacement("Strategy")
        rule.runOnIdle { nav.popBackStack() }
        until("said") { says("OK") }
        rule.onNodeWithText("OK").performClick()
        until("told") { session.contents!!.titleRefused.value == null }
        assertEquals("Roadmap", server.titleOf("a"))
    }

    // Shared or private.

    @Test fun aDraftIsMadePrivateOrSharedInItsBar() {
        server.put(doc, "a", draft = true)
        connect()
        until("private tasks") { session.privateTasksAvailable.value }
        host(open("a"))
        until("the choice") { shows(ContentTags.PRIVACY) }
        rule.onNode(hasTestTag(ContentTags.PRIVACY)).assertContentDescriptionEquals("Shared")
        rule.node(ContentTags.PRIVACY).performClick()
        until("both") { shows(ContentTags.privacy(true)) && shows(ContentTags.privacy(false)) }
        shot("draft-privacy")
        rule.node(ContentTags.privacy(true)).performClick()
        until("private") { server.privateOf("a") == true }
        until("said") { rule.onAllNodes(hasTestTag(ContentTags.PRIVACY)).fetchSemanticsNodes().single().config[androidx.compose.ui.semantics.SemanticsProperties.ContentDescription] == listOf("Private") }
        rule.node(ContentTags.PRIVACY).performClick()
        until("both again") { shows(ContentTags.privacy(false)) }
        rule.node(ContentTags.privacy(false)).performClick()
        until("shared") { server.privateOf("a") == false }
        // Its first name publishes it, and there is nothing left to choose.
        rule.node(ContentTags.TITLE).performClick()
        rule.node(ContentTags.TITLE).performTextInput("Launch plan")
        rule.node(ContentTags.TITLE).performImeAction()
        until("published") { !shows(ContentTags.PRIVACY) }
    }

    // Losing it.

    private fun disk(): List<String> = files.walk().filter { it.isFile }.filter { file -> SECRET.any { it in file.readBytes().toString(Charsets.ISO_8859_1) } }.map { it.name }.toList()
    private fun documents() = files.walk().filter { it.isFile && "owndocuments" in it.path }.map { it.name }.toList()

    /** Losing it while its conversation is open closes both, and says so once. */
    @Test fun oneMadePrivateWhileOpenClosesAndSaysSo() {
        server.put(doc, "a", "Launch plan", owner = "u2")
        connect()
        host(open("a"))
        until("the document") { shows(ContentTags.SIDEBAR) }
        rule.node(ContentTags.SIDEBAR).performClick()
        until("its conversation") { shows("chat a") }
        server.change("a", private = true)
        until("it closed") { stack() == listOf("home") && says("“Launch plan” is no longer available") }
        assertTrue(says("you no longer have access"))
        shot("access-lost")
        rule.onNodeWithText("OK").performClick()
        until("said once") { !says("no longer available") }
        assertTrue("a" !in session.catalog.value.agents && "task-a" !in session.catalog.value.tasks)
        until("nothing on the phone") { documents().isEmpty() }
    }

    /** With a page of its own over it, that goes too. */
    @Test fun itTakesThePagesOverIt() {
        server.put(doc, "a", "Launch plan", owner = "u2")
        connect()
        host(open("a"), TaskDocumentHistoryRoute("c", "a"))
        until("its history") { stack() == listOf("home", "a", "history") }
        server.change("a", private = true)
        until("both closed") { stack() == listOf("home") }
    }

    /** A policy takes one without a word of its own. */
    @Test fun onePoliciesTakeAwayIsForgottenToo() {
        server.put(list, "l", "Groceries", owner = "u2")
        server.todos = SECRET
        connect()
        host(open("l"))
        until("the todos, kept") { says(SECRET.first()) && disk().isNotEmpty() }
        server.hide("l")
        server.tell("policies.changed", JsonObject(emptyMap()))
        until("it closed") { stack() == listOf("home") && says("“Groceries” is no longer available") }
        until("nothing on the phone") { disk().isEmpty() }
    }

    /** A refusal that isn't `no_access` says nothing of the document: it stays open and on the phone, and a later answer settles it. */
    @Test fun anotherRefusalTakesNothingAway() {
        server.put(list, "l", "Groceries", owner = "u2")
        server.todos = SECRET
        connect()
        host(open("l"))
        until("the todos, kept") { says(SECRET.first()) && disk().isNotEmpty() }
        server.refusesReads = true
        session.contents!!.refused("l")
        until("asked") { server.calls.any { it == "GET /v0/agents/l" } }
        aWhile()
        assertEquals("open to read", listOf("home", "l"), stack())
        assertTrue(says(SECRET.first()) && says("View only") && disk().isNotEmpty())
        server.refusesReads = false
        server.hide("l")
        server.tell("policies.changed", JsonObject(emptyMap()))
        until("it closed") { stack() == listOf("home") }
        until("nothing on the phone") { disk().isEmpty() }
    }

    /** Lost with a read of it under way: what the read brings afterwards is neither shown nor kept. */
    @Test fun aReadUnderWayAsItIsLostLeavesNothing() {
        server.put(list, "l", "Groceries", owner = "u2")
        server.put(doc, "a", "Launch plan", owner = "u2")
        server.todos = SECRET
        connect()
        host()
        val answer = CompletableDeferred<Unit>()
        server.slow = answer
        rule.runOnIdle { nav.navigate(open("l")) }
        until("the todos asked for") { server.calls.any { it == "GET /v0/todo-lists/l/todos" } }
        rule.runOnIdle { nav.navigate(open("a")) }
        until("the document asked for") { server.calls.any { it == "GET /v0/documents/a/state" } }
        server.slow = null
        server.change("l", private = true)
        server.change("a", private = true)
        until("both lost") { session.catalog.value.tasks.isEmpty() && stack() == listOf("home") }
        answer.complete(Unit)
        aWhile()
        assertEquals(emptyList<String>(), disk())
        assertEquals(emptyList<String>(), documents())
        assertTrue(session.catalog.value.agents.isEmpty())
    }

    /** Leaving the server closes its session and deletes what it kept: a read answered after that brings nothing back. */
    @Test fun leavingTheServerWithAReadUnderWayLeavesNothing() {
        server.put(list, "l", "Groceries", owner = "u2")
        server.put(doc, "a", "Launch plan", owner = "u2")
        server.todos = SECRET
        connect()
        host()
        val answer = CompletableDeferred<Unit>()
        server.slow = answer
        rule.runOnIdle { nav.navigate(open("l")) }
        until("the todos asked for") { server.calls.any { it == "GET /v0/todo-lists/l/todos" } }
        rule.runOnIdle { nav.navigate(open("a")) }
        until("the document asked for") { server.calls.any { it == "GET /v0/documents/a/state" } }
        val closing = scope.launch { session.close(); withContext(Dispatchers.IO) { files.listFiles()?.forEach { it.deleteRecursively() } } }
        until("closed") { closing.isCompleted }
        answer.complete(Unit)
        session.keepResource("todos.late", buildJsonObject { put("text", SECRET.first()) })
        aWhile()
        assertEquals(emptyList<String>(), files.walk().filter { it.isFile }.map { it.name }.toList())
    }

    /** Nothing of the conversation stays on the phone once access is gone, and whoever still holds it writes nothing back. */
    @Test fun losingItTakesTheConversationOffThePhone() {
        server.put(doc, "a", "Launch plan", owner = "u2")
        connect()
        val history = buildJsonObject { put("runs", "secret") }
        val read = com.slopus.happy.agent.AgentCatalog.decodeAgent(session.catalog.value.agents.getValue("a"))!!
        fun onDisk(block: () -> Unit) = runBlocking { withContext(Dispatchers.IO) { block() } }
        onDisk { session.keepChat("a", history); assertEquals(history, session.keptChat("a")) }
        server.change("a", private = true)
        until("forgotten") { "a" !in session.catalog.value.agents }
        until("its history too") { runBlocking { withContext(Dispatchers.IO) { session.cachedResource("conversationa") == null } } }
        onDisk {
            session.keepChat("a", history)
            assertEquals(null, session.keptChat("a"))
            assertEquals(null, session.cachedResource("conversationa"))
        }
        // Read before it was lost and answered after: it doesn't bring it back.
        session.upsertAgent(read)
        assertFalse("a" in session.catalog.value.agents)
        assertEquals(ContentShown.Asking, session.contentShownNow("a"))
        // Theirs again, it is kept again.
        server.change("a", private = false, told = false)
        agent.frames.trySend(Wire.hello("c9", gap = true))
        until("back") { "a" in session.catalog.value.agents }
        until("kept again") { runBlocking { withContext(Dispatchers.IO) { session.keepChat("a", history); session.keptChat("a") == history } } }
    }

    /** Words the server refused are said wherever the person is, and copied whole. */
    @Test fun editsThatWereNotSavedAreSaidWithTheirWords() {
        server.put(doc, "a", "Launch plan")
        connect()
        host()
        session.unsavedEdits.add(doc, "a", "Typed on the plane")
        until("said") { says("Changes not saved") && says("Launch plan") && says("Typed on the plane") }
        shot("not-saved")
        rule.onNodeWithText("Copy my text").performClick()
        until("told") { !says("Changes not saved") }
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        assertEquals("Typed on the plane", clipboard.primaryClip!!.getItemAt(0).text.toString())
        assertTrue(session.unsavedEdits.edits.value.isEmpty())
    }

    // Making one.

    /** Under the same IDs it is the same one, though the first answer was lost; an empty one left behind is opened again by its own kind alone. */
    @Test fun makingOneTwiceMakesOne() {
        connect()
        fun ids() = com.slopus.happy.agent.AgentClient.let { com.slopus.happy.conversation.NewTask(it.newId(), it.newId(), it.newId(), it.newId()) }
        val first = ids()
        server.loseNextAnswer = true
        runBlocking {
            assertTrue(runCatching { session.createContent(doc, first) }.isFailure)
            val made = session.createContent(doc, first)
            assertEquals(first.agentId, made)
            assertEquals("the empty one", made, session.createContent(doc, ids()))
            val groceries = session.createContent(list, ids())
            assertFalse(groceries == made)
        }
        assertEquals(2, server.agents().size)
        val sent = server.bodies.first()
        assertEquals(buildJsonObject { put("kind", "document") }, sent["about"])
        assertEquals(JsonPrimitive(true), sent["draft"])
        assertFalse("never named by its placeholder", "name" in sent)
        assertTrue(session.contentShownNow(first.agentId).let { it is ContentShown.Content && it.task.draft && it.task.title == null })
        assertEquals("and no new thread reopens one", null, session.catalog.value.emptyDraftAgent())
    }

    // Pictures.

    /** The whole screen as people see it, light and dark, a writer's and a reader's. */
    /** The empty chat was a fixed page: its last suggestions lay under the composer of a phone on its side. */
    @Test @Config(qualifiers = "w891dp-h411dp-land-xhdpi", fontScale = 1.3f) fun everySuggestionIsReachedInALowWindow() {
        server.put(list, "x", "Offsite", owner = "u1", writes = true)
        connect()
        host(open("x"))
        until("the page") { shows(ContentTags.SIDEBAR) }
        rule.node(ContentTags.SIDEBAR).performClick()
        until("its conversation") { shows("chat x") }
        val composer = rule.onNodeWithText("Type a message ...", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        for (words in listOf("What should be done first?", "Tidy up this list", "Split big todos into smaller ones")) {
            rule.onNodeWithText(words).performScrollTo().assertIsDisplayed()
            val at = rule.onNodeWithText(words).fetchSemanticsNode().boundsInRoot
            assertTrue("$words at $at, the composer at $composer", at.height > 0 && at.bottom <= composer.top)
        }
    }

    private fun picture(kind: ContentKind, name: String, reads: Boolean = false, dark: Boolean = false, empty: Boolean = false, custom: CustomTheme? = null, chat: Boolean = false, title: String? = null) {
        org.junit.Assume.assumeTrue(dir != null)
        server.put(kind, "x", if (empty) null else title ?: if (kind == doc) "Launch plan" else "Offsite", owner = if (reads) "u2" else "u1", writes = !reads, draft = empty)
        server.emptyDocuments = empty
        if (!empty) {
            server.todos = listOf("Book the venue", "Send the invitations", "# Food", "Oat milk", "Bread and butter", "# Travel", "Trains for the team", "Find a hotel near the station, with breakfast", "Pick a date", "Ask who is coming")
            server.done = setOf("Pick a date", "Ask who is coming")
            server.authors = mapOf("Oat milk" to "u2", "Trains for the team" to "u2")
        }
        connect()
        until("private tasks") { session.privateTasksAvailable.value }
        host(open("x"), dark = dark, custom = custom)
        until("the page") { shows(if (kind == doc) DocumentScreenTags.TEXT else if (empty) "todo.rows" else "todo.row.todo0") }
        // What is done lies below a low window's end.
        if (kind == list && !empty && title == null) {
            until("those done") { shows("todo.completed") }
            rule.node("todo.completed").performClick()
            until("what is done") { shows("todo.row.todo9") }
        }
        assertTrue(shows(ContentTags.SIDEBAR) && shows(ContentTags.MORE))
        if (chat) {
            rule.node(ContentTags.SIDEBAR).performClick()
            until("its conversation") { shows("chat x") }
        }
        shot(name)
    }
    @Test fun documentLight() = picture(doc, "document-light")
    @Test fun documentDark() = picture(doc, "document-dark", dark = true)
    @Test fun untitledDocumentLight() = picture(doc, "document-untitled-light", empty = true)
    @Test fun viewOnlyDocumentLight() = picture(doc, "view-only-document-light", reads = true)
    @Test fun viewOnlyDocumentDark() = picture(doc, "view-only-document-dark", reads = true, dark = true)
    @Test fun todoListLight() = picture(list, "todo-list-light")
    @Test fun todoListDark() = picture(list, "todo-list-dark", dark = true)
    @Test fun viewOnlyTodoListLight() = picture(list, "view-only-todo-list-light", reads = true)
    @Test fun viewOnlyTodoListDark() = picture(list, "view-only-todo-list-dark", reads = true, dark = true)
    @Test fun emptyTodoListLight() = picture(list, "todo-list-empty-light", empty = true)
    @Test fun emptyTodoListDark() = picture(list, "todo-list-empty-dark", empty = true, dark = true)
    @Test fun sidebarOnAPhone() = picture(doc, "sidebar-phone-light", chat = true)
    @Test @Config(qualifiers = TABLET) fun todoListTablet() = picture(list, "todo-list-tablet-sidebar", chat = true)
    // Real windows: a Galaxy Z Fold7 either way up, a Pixel Fold and Pixel 9 Pro Fold on their sides, small tablets.
    @Test @Config(qualifiers = FOLD7_SIDE) fun documentFold7Sideways() = picture(doc, "document-fold7-832x750", chat = true)
    @Test @Config(qualifiers = FOLD7_UP) fun documentFold7Upright() = picture(doc, "document-fold7-750x832", chat = true)
    @Test @Config(qualifiers = PIXEL_FOLD_SIDE) fun todoListPixelFold() = picture(list, "todo-list-pixelfold-841x701", chat = true)
    @Test @Config(qualifiers = PIXEL_FOLD_UP) fun todoListPixelFoldUpright() = picture(list, "todo-list-pixelfold-674x841", chat = true)
    @Test @Config(qualifiers = TABLET_UP) fun documentTabletUpright() = picture(doc, "document-tablet-800x1280", chat = true)
    @Test @Config(qualifiers = TABLET) fun documentTabletDark() = picture(doc, "document-tablet-dark-1280x800", chat = true, dark = true)
    @Test @Config(qualifiers = SMALL_PHONE) fun documentSmallPhone() = picture(doc, "document-small-phone-360x640", empty = true)
    @Test @Config(qualifiers = FOLD7_SIDE, fontScale = 1.5f) fun documentFold7LargeText() = picture(doc, "document-fold7-large-text", chat = true)
    @Test @Config(qualifiers = "ar-rXB-ldrtl-w832dp-h750dp-xhdpi") fun documentFold7Rtl() = picture(doc, "document-fold7-rtl", chat = true)
    // Where a bar is crowded: text at its largest, a long name, a phone on its side.
    private val long = "Weekend in the mountains with everyone from the Lisbon office"
    @Test @Config(fontScale = 2f) fun documentLargestText() = picture(doc, "document-largest-text", title = long)
    @Test @Config(fontScale = 2f) fun viewOnlyListLargestText() = picture(list, "view-only-todo-list-largest-text", reads = true, title = long)
    @Test @Config(fontScale = 2f) fun untitledLargestText() = picture(doc, "document-untitled-largest-text", empty = true)
    @Test @Config(qualifiers = "w891dp-h411dp-land-xhdpi") fun documentPhoneSideways() = picture(doc, "document-phone-sideways", title = long)
    @Test @Config(qualifiers = "w891dp-h411dp-land-xhdpi") fun todoListPhoneSidewaysChat() = picture(list, "todo-list-phone-sideways-chat", chat = true, title = long)
    @Test @Config(qualifiers = SMALL_PHONE) fun todoListSmallPhoneLongTitle() = picture(list, "todo-list-small-phone-long-title", title = long)
    @Test @Config(qualifiers = FOLD7_UP, fontScale = 2f) fun todoListFold7LargestText() = picture(list, "todo-list-fold7-largest-text", chat = true, title = long)
    @Test @Config(qualifiers = PIXEL_FOLD_SIDE) fun questPixelFold() = questPicture("quest-pixelfold-841x701", chat = true)

    /** What the home list's button does on an open foldable, where the list gave way to a page and its chat. */
    @Test @Config(qualifiers = PIXEL_FOLD_SIDE) fun theHomeButtonBringsTheListBack() {
        server.put(list, "x", "Offsite", owner = "u1", writes = true)
        server.todos = listOf("Book the venue", "Send the invitations", "# Food", "Oat milk", "Bread and butter", "# Travel", "Trains for the team")
        connect()
        host(shell = true)
        until("the list") { says("Offsite") }
        rule.onNodeWithText("Offsite").performClick()
        until("the page") { shows("todo.row.todo0") && shows(SidebarTags.SIDEBAR) }
        shot("choice-home-button-1-list-and-page")
        rule.node(ContentTags.SIDEBAR).performClick()
        until("its conversation") { shows("chat x") }
        assertFalse("the list gave way", shows(SidebarTags.SIDEBAR))
        assertTrue(shows("todo.row.todo0"))
        shot("choice-home-button-2-page-and-conversation")
        rule.node(MainPanelTags.TOGGLE).performClick()
        until("the list again") { shows(SidebarTags.SIDEBAR) && !shows("chat x") }
        assertTrue(shows("todo.row.todo0"))
        shot("choice-home-button-3-after-the-home-button")
    }

    private fun questPicture(name: String, chat: Boolean = false, dark: Boolean = false, own: Boolean = true) {
        org.junit.Assume.assumeTrue(dir != null)
        questsAlone()
        server.put(quest, "q", "Website relaunch", owner = "u2", avatar = rocket.takeIf { own })
        rows = listOf(
            Message("m1", "user", 1_000, listOf(Block.Text("Can we ship the new pricing page first?"))),
            Message("m2", "agent", 2_000, listOf(Block.Text("Yes. It has no open dependencies, so I moved it to the front and asked Sam for the final copy."))),
        ).flatMap { ConversationRowBuilder.build(it, "q", null, false) }.asReversed()
        connect()
        host(open("q"), dark = dark)
        until("the quest") { shows(QuestTags.NAME) && says("Owned by Ada Lovelace") }
        if (chat) {
            rule.node(ContentTags.SIDEBAR).performClick()
            until("its chat") { shows("chat q") }
        }
        shot(name)
    }
    @Test fun questLight() = questPicture("quest-tab-light")
    @Test fun questDark() = questPicture("quest-tab-dark", dark = true)
    @Test fun questPlaceholder() = questPicture("quest-tab-placeholder-light", own = false)
    @Test fun questChatPhone() = questPicture("quest-tab-chat-phone", chat = true)
    @Test @Config(qualifiers = TABLET) fun questTablet() = questPicture("quest-tab-chat-tablet", chat = true)
    @Test @Config(qualifiers = TABLET) fun questTabletDark() = questPicture("quest-tab-chat-tablet-dark", chat = true, dark = true)
    /** A library theme's own ground and cards. */
    @Test fun customThemeTodoList() = picture(list, "todo-list-custom-theme", custom = CustomTheme("t", "Gruvbox", dark = true, mapOf(
        "surface" to "#282828", "surface-high" to "#32302f", "channel-background" to "#1d2021", "text" to "#ebdbb2", "text-secondary" to "#a89984",
    ).mapValues { ThemeSettings.color(it.value)!! }))

    private companion object {
        const val TABLET = "w1280dp-h800dp-xhdpi"
        const val TABLET_UP = "w800dp-h1280dp-xhdpi"
        const val FOLD7_SIDE = "w832dp-h750dp-xhdpi"
        const val FOLD7_UP = "w750dp-h832dp-xhdpi"
        const val PIXEL_FOLD_SIDE = "w841dp-h701dp-xhdpi"
        const val PIXEL_FOLD_UP = "w674dp-h841dp-xhdpi"
        const val SMALL_PHONE = "w360dp-h640dp-xhdpi"
        val SECRET = listOf("Aardvark milk", "Quokka bread")
        val PEOPLE = listOf("u1" to "Sam Rivers", "u2" to "Ada Lovelace", "u3" to "Grace Hopper", "u4" to "Linus Pauling")
    }
}
