package com.slopus.happy.ui.content

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.TaskAccess
import com.slopus.happy.content.ContentShown
import com.slopus.happy.content.ContentTask
import com.slopus.happy.content.LostContent
import com.slopus.happy.content.TitleRefused
import com.slopus.happy.content.UnsavedEdits
import com.slopus.happy.documents.DocumentHome
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.share.SharedInbox
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.artifacts.TaskArtifactFileEntry
import com.slopus.happy.ui.artifacts.TaskArtifactFileRoute
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.connection.LocalHappyLinks
import com.slopus.happy.ui.conversation.ConversationDetailsRoute
import com.slopus.happy.ui.conversation.ConversationHolder
import com.slopus.happy.ui.conversation.ConversationPlace
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.FOCUS
import com.slopus.happy.ui.conversation.ToolCallRoute
import com.slopus.happy.ui.conversation.refusalText
import com.slopus.happy.ui.conversation.shownConversation
import com.slopus.happy.ui.documents.DocumentHistoryScreen
import com.slopus.happy.ui.documents.DocumentVersionScreen
import com.slopus.happy.ui.goBack
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.page
import com.slopus.happy.ui.references.ReferenceOpener
import com.slopus.happy.ui.todos.TodoDeletedScreen
import com.slopus.happy.ui.todos.TodoHistoryScreen
import com.slopus.happy.ui.todos.rememberTodoActions
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable

/** A task's document's permanent changes, and the document as it stood after one, by its agent. */
@Serializable data class TaskDocumentHistoryRoute(val connectionId: String, val agentId: String)
@Serializable data class TaskDocumentVersionRoute(val connectionId: String, val agentId: String, val seq: Int, val author: String)
/** A task's todo list's deleted todos, and one todo's revisions, by its agent. */
@Serializable data class TaskDeletedTodosRoute(val connectionId: String, val agentId: String)
@Serializable data class TaskTodoRoute(val connectionId: String, val agentId: String, val todoId: String, val text: String = "")

/** The agent whose task [entry]'s page belongs to: the one it shows, or the one it hangs from; null for a page of none. */
internal fun agentOf(entry: NavBackStackEntry): String? = with(entry.destination) {
    when {
        hasRoute<ConversationRoute>() -> entry.toRoute<ConversationRoute>().agentId ?: entry.shownConversation()?.agentId
        hasRoute<ConversationDetailsRoute>() -> entry.toRoute<ConversationDetailsRoute>().agentId
        hasRoute<ToolCallRoute>() -> entry.toRoute<ToolCallRoute>().agentId
        hasRoute<TaskDocumentHistoryRoute>() -> entry.toRoute<TaskDocumentHistoryRoute>().agentId
        hasRoute<TaskDocumentVersionRoute>() -> entry.toRoute<TaskDocumentVersionRoute>().agentId
        hasRoute<TaskDeletedTodosRoute>() -> entry.toRoute<TaskDeletedTodosRoute>().agentId
        hasRoute<TaskTodoRoute>() -> entry.toRoute<TaskTodoRoute>().agentId
        hasRoute<TaskArtifactFileRoute>() -> entry.toRoute<TaskArtifactFileRoute>().agentId
        else -> null
    }
}

/** The agent [entry]'s page shows: its route's, or that of the new chat it began as, once it has one. */
@Composable
private fun rememberPageAgent(entry: NavBackStackEntry, route: ConversationRoute): String? {
    route.agentId?.let { return it }
    var agentId by remember(entry) { mutableStateOf(entry.shownConversation()?.agentId) }
    LaunchedEffect(entry) { agentId = ConversationHolder.composed.mapNotNull { entry.shownConversation()?.agentId }.first() }
    return agentId
}

/**
 * A conversation's page, whatever led to it: [chat] alone, or for a task with
 * content that, with [chat] in the sidebar at its end ([ContentWithSidebar]).
 * It turns in place the moment its task gets content, the conversation then
 * in the sidebar, open. An agent this phone hasn't met is read first where the
 * server's tasks may have content, for [ASK_MILLIS] at most; one that can't
 * be read opens as it always did, and still turns should it be told later.
 */
@Composable
internal fun ContentPageEntry(session: AgentSession?, nav: NavHostController, entry: NavBackStackEntry, route: ConversationRoute, chat: @Composable (ConversationPlace) -> Unit) {
    val sidebar = rememberContentSidebar()
    val back: () -> Unit = remember(nav) { { nav.goBack() } }
    // How often the content has sent the conversation something: each time that goes to its newest end.
    var sent by remember(entry) { mutableIntStateOf(0) }
    val agentId = if (session?.contents == null) null else rememberPageAgent(entry, route)
    val shows = remember(session, agentId) { if (session == null || agentId == null) flowOf(ContentShown.Plain) else session.contentShown(agentId) }
        .collectAsStateWithLifecycle(remember(session, agentId) { if (session == null || agentId == null) ContentShown.Plain else session.contentShownNow(agentId) })
    var asked by remember(session, agentId) { mutableStateOf(route.agentId == null) }
    if (session != null && agentId != null && route.agentId != null) LaunchedEffect(session, agentId) {
        val read = launch { session.meetContent(agentId) }
        withTimeoutOrNull(ASK_MILLIS) { read.join() }
        // What it learnt reaches the page a moment later: not the conversation in between.
        if (session.contentShownNow(agentId) != ContentShown.Asking) snapshotFlow { shows.value }.first { it != ContentShown.Asking }
        asked = true
    }
    // What the page showed last, which it keeps until it closes ([ContentEffects]) should its task go.
    var last by remember(session, agentId) { mutableStateOf<ContentTask?>(null) }
    val shown = shows.value
    val content = (shown as? ContentShown.Content)?.task
    if (content != null && last != content) last = content
    val waits = shown == ContentShown.Asking && (!asked || last != null)
    if (content != null && session != null) SidebarRequests(session, entry, route, content, sidebar)
    ContentWithSidebar(
        sidebar,
        content = when {
            content != null && session != null -> ({ TaskContent(session, content, nav, entry, route, sidebar) { sent++; sidebar.open() } })
            waits -> ({ PlaceScaffold("", back, ContentTags.SCREEN) { if (last == null) LoadingIndicator() } })
            else -> null
        },
        chat = {
            // Of a task that went, nothing is drawn or read again.
            if (!waits) chat(if (content == null) ConversationPlace(back) else ConversationPlace(sidebar::close, content, sidebar.fits, sent))
        },
    )
}

private const val ASK_MILLIS = 3_000L

/** Opens [sidebar] for whatever is meant for the conversation in it: a message the page was opened at or is asked for, words or files put in its composer, a reply or a forward. */
@Composable
private fun SidebarRequests(session: AgentSession, entry: NavBackStackEntry, route: ConversationRoute, content: ContentTask, sidebar: ContentSidebar) {
    var routed by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(entry) {
        if (!routed && (route.messageId != null || route.prefill != null || route.attach)) sidebar.open()
        routed = true
        entry.savedStateHandle.getStateFlow<String?>(FOCUS, null).filterNotNull().collect { sidebar.open() }
    }
    LaunchedEffect(session, content.agentId) {
        val key = MessagingSource.agentDraft(content.agentId)
        combine(SharedInbox.forChat, session.messaging?.composing ?: flowOf(null)) { files, composing -> files?.entryId == entry.id || composing == key }
            .collect { if (it) sidebar.open() }
    }
}

/** [content]'s page, and where it goes from there. Its task is opened as any is: one the person left is joined again, one archived that is theirs to restore comes back. */
@Composable
private fun TaskContent(session: AgentSession, content: ContentTask, nav: NavHostController, entry: NavBackStackEntry, route: ConversationRoute, sidebar: ContentSidebar, converse: () -> Unit) {
    LaunchedEffect(session, content.agentId) {
        var opened: TaskAccess? = null
        session.taskAccess(content.agentId).filterNotNull().collect { access ->
            if (!access.opensAfter(opened)) return@collect
            opened = access
            session.bringIn(access)
        }
    }
    val happyLinks = LocalHappyLinks.current
    val places = remember(nav, entry, session, happyLinks) {
        ContentPlaces(
            route.connectionId, onBack = { nav.goBack() }, open = { if (nav.currentBackStackEntry === entry) nav.navigate(it) },
            opener = ReferenceOpener(nav, route.connectionId, session.references, happyLinks, session::isHere),
            converse = converse,
        )
    }
    ContentScreen(session, content, fresh = route.keyboard, places, sidebar)
}

/** The pages under a task's content, each kind's own. */
fun NavGraphBuilder.contentRoutes(graph: AppGraph, nav: NavHostController) {
    val back: () -> Unit = { nav.popBackStack() }
    page<TaskDocumentHistoryRoute> { entry ->
        val route = entry.toRoute<TaskDocumentHistoryRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) } ?: return@page
        DocumentHistoryScreen(session, route.agentId, back, DocumentHome.Own) { seq, author -> nav.navigate(TaskDocumentVersionRoute(route.connectionId, route.agentId, seq, author)) }
    }
    page<TaskDocumentVersionRoute> { entry ->
        val route = entry.toRoute<TaskDocumentVersionRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) } ?: return@page
        DocumentVersionScreen(session, route.agentId, route.seq, route.author, DocumentHome.Own, back)
    }
    page<TaskDeletedTodosRoute> { entry ->
        val route = entry.toRoute<TaskDeletedTodosRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) } ?: return@page
        val shown by remember(session, route.agentId) { session.contentShown(route.agentId) }.collectAsStateWithLifecycle(session.contentShownNow(route.agentId))
        val open: (Any) -> Unit = remember(nav) { { nav.navigate(it) } }
        TodoDeletedScreen(
            session, route.agentId, back, open, session.todoLists,
            rememberTodoActions(session, route.agentId, open, session.todoLists) { todo -> TaskTodoRoute(route.connectionId, route.agentId, todo.id, todo.heading ?: todo.text) },
            editable = (shown as? ContentShown.Content)?.task?.writes == true,
        )
    }
    page<TaskArtifactFileRoute> { entry -> TaskArtifactFileEntry(graph, nav, entry.toRoute()) }
    page<TaskTodoRoute> { entry ->
        val route = entry.toRoute<TaskTodoRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) } ?: return@page
        TodoHistoryScreen(session, route.agentId, route.todoId, route.text, back, session.todoLists)
    }
}

/** The page to go back to in [stack], each its entry and its agent, so that none of [agents]' is left; null where there is none of them. */
internal fun belowLost(stack: List<Pair<String, String?>>, agents: Set<String>): String? {
    val first = stack.indexOfFirst { it.second in agents }
    return if (first <= 0) null else stack[first - 1].first
}

/**
 * What a server's tasks with content say over whatever is on screen: one the
 * person can no longer read closes, with its conversation and every page under
 * it, and says so plainly unless they deleted it themselves; changes the
 * server refused weren't saved, with their words to copy
 * ([com.slopus.happy.content.UnsavedEditsBoard]); and a title that didn't
 * take. One at a time, what was typed first.
 */
@Composable
fun ContentEffects(nav: NavHostController, session: AgentSession?) {
    val contents = session?.contents ?: return
    var closed by remember(session) { mutableStateOf<LostContent?>(null) }
    LaunchedEffect(session, nav) {
        contents.lost.collect { all ->
            for (lost in all) {
                val stack = nav.backStackEntries.value.filter { it.destination !is NavGraph }.map { it.id to agentOf(it) }
                val open = stack.any { it.second in lost.agents }
                belowLost(stack, lost.agents)?.let { below -> while (nav.currentBackStackEntry?.id != below) if (!nav.popBackStack()) break }
                // Said to someone who had it open; anyone else sees it gone from their list.
                if (open && !lost.quiet) closed = lost
                contents.told(lost)
            }
        }
    }
    val unsaved = session.unsavedEdits.edits.collectAsStateWithLifecycle().value.firstOrNull()
    val refused = contents.titleRefused.collectAsStateWithLifecycle().value
    val lost = closed
    when {
        unsaved != null -> UnsavedEditsAlert(unsaved) { session.unsavedEdits.dismiss(unsaved) }
        lost != null -> ContentLostAlert(lost) { closed = null }
        refused != null -> TitleRefusedAlert(refused) { contents.titleRefused(null) }
    }
}

/** Changes that weren't saved, with what was typed: enough of it to know it by, and all of it to copy. */
@Composable
internal fun UnsavedEditsAlert(edits: UnsavedEdits, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val body = stringResource(R.string.content_unsaved_body, edits.kind.title(edits.title))
    HappyAlert(
        Alert(
            stringResource(R.string.content_unsaved_title),
            if (edits.text.isEmpty()) body else body + "\n\n" + if (edits.text.length > SHOWN) edits.text.take(SHOWN).trimEnd() + "…" else edits.text,
            listOfNotNull(
                AlertButton(stringResource(R.string.content_unsaved_copy)) { copyToClipboard(context, edits.text) }.takeIf { edits.text.isNotEmpty() },
                AlertButton(stringResource(R.string.common_ok)),
            ),
            // Their words are nowhere else: a tap beside it loses nothing.
            cancelable = edits.text.isEmpty(),
        ),
        onDismiss,
    )
}

@Composable
internal fun ContentLostAlert(lost: LostContent, onDismiss: () -> Unit) = HappyAlert(
    Alert(
        stringResource(R.string.content_lost_title, lost.kind.title(lost.title)),
        stringResource(R.string.content_lost_body),
        listOf(AlertButton(stringResource(R.string.common_ok))),
    ),
    onDismiss,
)

@Composable
internal fun TitleRefusedAlert(refused: TitleRefused, onDismiss: () -> Unit) = HappyAlert(
    Alert(
        stringResource(R.string.content_title_failed),
        LocalResources.current.refusalText(refused.reason).ifBlank { null },
        listOf(AlertButton(stringResource(R.string.common_ok))),
    ),
    onDismiss,
)

private const val SHOWN = 300
