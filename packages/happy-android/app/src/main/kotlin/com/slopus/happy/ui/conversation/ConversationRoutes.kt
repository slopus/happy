package com.slopus.happy.ui.conversation

import com.slopus.happy.conversation.messageId
import com.slopus.happy.ui.messaging.forwardedFile
import com.slopus.happy.ui.spaces.openSpace
import com.slopus.happy.agent.Permission
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.ChatAddress
import com.slopus.happy.analytics.FailureKind
import com.slopus.happy.analytics.ProviderErrorCode
import com.slopus.happy.analytics.ProviderKind
import com.slopus.happy.analytics.SessionClient
import com.slopus.happy.ui.backStackEntries

import com.slopus.happy.connection.LinkState
import com.slopus.happy.connection.networkPath
import com.slopus.happy.ui.files.workspaceSource
import com.slopus.happy.ui.chat.rememberShownLinkState
import com.slopus.happy.ui.goBack
import com.slopus.happy.ui.page
import com.slopus.happy.ui.passOnBack
import com.slopus.happy.ui.plugins.openPlugin
import com.slopus.happy.ui.connection.openBilling
import com.slopus.happy.ui.pipelines.PipelineRunRoute
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import com.slopus.happy.conversation.named
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.withResumed
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.TaskAccess
import com.slopus.happy.agent.string
import com.slopus.happy.agent.botName
import com.slopus.happy.chat.obj
import com.slopus.happy.conversation.AgentRequest
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ConversationApiException
import com.slopus.happy.conversation.ConversationKeeper
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationSignal
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.conversation.RowTypesetter
import com.slopus.happy.conversation.KeptMedia
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.conversation.NewTask
import com.slopus.happy.conversation.UnsentWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.conversation.WorkKind
import com.slopus.happy.media.MediaPiece
import kotlinx.serialization.json.JsonObject
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.artifacts.openArtifact
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import androidx.compose.ui.platform.LocalContext
import com.slopus.happy.ui.artifacts.openBrowser
import com.slopus.happy.ui.artifacts.openComputerLink
import com.slopus.happy.ui.genui.GenUiInline
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.ui.artifacts.ArtifactThumbnails
import com.slopus.happy.ui.artifacts.computerName
import com.slopus.happy.ui.browser.LinkOpener
import com.slopus.happy.ui.browser.ProvideLinks
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import com.slopus.happy.ui.stickers.stickerRoutes
import com.slopus.happy.ui.viewers.ViewersSlot
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.viewers.ViewerTarget

/**
 * One conversation of the agent connection [connectionId]; [agentId] null
 * is a new, empty chat. [prefill] goes in the composer once, unsent
 * ([Conversation.prefill]).
 */
@Serializable data class ConversationRoute(
    val connectionId: String,
    val agentId: String? = null,
    val prefill: String? = null,
    /** New work opens with "+"'s sheet up (search's "New task with a picture", happy-ios 7a605f6ce). */
    val attach: Boolean = false,
    /** It opens at this message, scrolled to and flashed ([openMessage]). */
    val messageId: String? = null,
    /** New work picked from the New Tab's list ([NewTabRoute]): the keyboard comes up as it opens, for a document or a todo list on its title. */
    val keyboard: Boolean = false,
)

/** The connection's Chief of Staff chat, found when opened, with [prefix] waiting in its composer. */
@Serializable data class ChiefOfStaffRoute(val connectionId: String, val prefix: String)

/** A conversation's agent page ([AgentPageEntry]). */
@Serializable data class ConversationDetailsRoute(val connectionId: String, val agentId: String)

/** One tool call of [agentId]'s conversation on its own screen ([ToolCallEntry]); with [file], that one file of its edit. */
@Serializable data class ToolCallRoute(
    val connectionId: String, val agentId: String, val callId: String, val file: String? = null,
    /** Saved with the route so restoring an open summary never has to scan history. */
    val detailMessageId: String? = null,
)

/** A workspace's changes against its comparison base ([WorkspaceChangesEntry]). */
@Serializable data class WorkspaceChangesRoute(val connectionId: String, val workspaceId: String)

/** The conversation screens. HappyApp's NavHost calls this once. */
fun NavGraphBuilder.conversationRoutes(graph: AppGraph, nav: NavHostController) {
    page<ConversationRoute> { entry ->
        val route = entry.toRoute<ConversationRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
        // A task with content opens as that, with this conversation beside it, whatever led here.
        com.slopus.happy.ui.content.ContentPageEntry(session, nav, entry, route) { place -> ConversationEntry(graph, nav, route, entry, place) }
    }
    page<ChiefOfStaffRoute> { entry ->
        val route = entry.toRoute<ChiefOfStaffRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
        val api = remember(session) { session?.let { ConversationApi(it.conversationRequest()) } }
        // Its name as the computer calls it, live: bootstrap's chiefOfStaff, else the bot whose systemKey is chief_of_staff (desktop ca4c303f).
        val chief by remember(session) { session?.chiefOfStaffName ?: flowOf(null) }
            .collectAsStateWithLifecycle(initialValue = remember(session) { session?.chiefOfStaffName?.value })
        ChiefOfStaffEntry(nav, entry, api, chief)
    }
    page<ConversationDetailsRoute> { entry ->
        val route = entry.toRoute<ConversationDetailsRoute>()
        AgentPageEntry(graph, nav, route)
    }
    page<ToolCallRoute> { entry ->
        val route = entry.toRoute<ToolCallRoute>()
        ToolCallEntry(graph, nav, route)
    }
    page<WorkspaceChangesRoute> { entry ->
        val route = entry.toRoute<WorkspaceChangesRoute>()
        WorkspaceChangesEntry(graph, nav, route)
    }
    newTabRoutes(graph, nav)
    stickerRoutes(graph, nav)
    page<com.slopus.happy.ui.bots.BotSettingsRoute> { entry ->
        com.slopus.happy.ui.bots.BotSettingsEntry(graph, nav, entry.toRoute())
    }
}

/** Opens a conversation over whatever is up, with [prefill] waiting unsent in its composer. */
fun NavHostController.openConversation(connectionId: String, agentId: String, prefill: String? = null) {
    navigate(ConversationRoute(connectionId, agentId, prefill))
}

/**
 * A conversation a voice call opens (iOS's `CallNavigation`): in place of a
 * conversation on top (and of the New Tab's list it was picked from), so
 * going from one to the next never piles them up behind each other; pushed
 * over anything else (home, Settings, a profile), which stays under it.
 */
fun NavHostController.openConversationInPlace(connectionId: String, agentId: String) {
    val chat = currentBackStackEntry?.takeIf { it.destination.hasRoute<ConversationRoute>() }
    val replaced = if (chat != null) newTabUnder(chat) ?: chat else newTabEntry()
    navigate(ConversationRoute(connectionId, agentId)) {
        if (replaced != null) popUpTo(replaced.destination.id) { inclusive = true }
    }
}

/**
 * The [com.slopus.happy.ui.widgets.WidgetHost] of [session]'s screens: a
 * widget's links open as a message's do, with every action a widget may hold.
 * Home's go through its [go]: on the tablet, the main panel's new root.
 */
@Composable
internal fun rememberWidgetHost(
    graph: AppGraph,
    session: com.slopus.happy.agent.AgentSession,
    nav: NavHostController,
    connectionId: String,
    agentId: String? = null,
    go: com.slopus.happy.ui.tablet.MainPanelOpener = com.slopus.happy.ui.tablet.MainPanelOpener.Push,
): com.slopus.happy.ui.widgets.WidgetHost {
    val happyLinks = com.slopus.happy.ui.connection.LocalHappyLinks.current
    val scope = rememberCoroutineScope()
    val shownGo by androidx.compose.runtime.rememberUpdatedState(go)
    return remember(graph, session, nav, connectionId, happyLinks, scope, agentId) {
        val references = com.slopus.happy.ui.references.ReferenceOpener(nav, connectionId, session.references, happyLinks, session::isHere)
        com.slopus.happy.ui.widgets.widgetHost(
            session,
            onOpenWeb = { url -> shownGo.open(null) { nav.openBrowser(connectionId, url, agentId) } },
            onOpenLink = { url ->
                var opened = false
                shownGo.open(null) { opened = references.open(url) }
                opened
            },
            opensLink = references::opens,
            onOpenPlugin = { plugin -> shownGo.open(null) { nav.openPlugin(connectionId, plugin.id, installationId = plugin.installationId) } },
            onOpenBilling = { shownGo.open(null) { nav.openBilling(graph, connectionId, scope) } },
            onOpenComputer = { link -> shownGo.open(null) { nav.openComputerLink(connectionId, link, agentId) } },
        )
    }
}

/**
 * Opens the connection's Chief of Staff chat with [prefix] in its
 * composer. The chief is looked up when the screen opens; once found the
 * chat takes this screen's place, so Back returns to where this was opened.
 */
fun NavHostController.openChiefOfStaff(connectionId: String, prefix: String) {
    // The first action owns the lookup even if a second tap requests a different edit.
    if (currentBackStackEntry?.destination?.hasRoute<ChiefOfStaffRoute>() == true) return
    navigate(ChiefOfStaffRoute(connectionId, prefix))
}

/**
 * A new, empty chat at once, without the New Tab's list ([openNewTab]): one
 * with a picture to add, or an agent's draft. Pushed from home; from a chat
 * it replaces that chat (animated by the NavHost's transition), so Back goes home.
 */
fun NavHostController.composeConversation(connectionId: String, attach: Boolean = false) {
    val current = currentBackStackEntry
    if (current?.destination?.hasRoute<ConversationRoute>() == true) {
        navigate(ConversationRoute(connectionId, attach = attach)) {
            popUpTo(current.destination.id) { inclusive = true }
        }
    } else {
        navigate(ConversationRoute(connectionId, attach = attach))
    }
}

/** The conversation [entry] shows, once its screen holds one ([ConversationHolder]), beside its task's content where it has some; null for any other page. */
internal fun NavBackStackEntry.shownConversation(): Conversation? {
    if (!destination.hasRoute<ConversationRoute>()) return null
    val none = object : ViewModelProvider.Factory {}
    return try {
        ViewModelProvider.create(viewModelStore, none)["conversation", ConversationHolder::class].conversation
    } catch (_: Exception) {
        null
    }
}

/**
 * The chat of [agentId] held on this back stack, if its screen's state is
 * still kept there: a page over it reads what it already shows instead of
 * waiting for the computer. Never makes one.
 */
internal fun NavHostController.heldConversation(connectionId: String, agentId: String): Conversation? {
    val none = object : ViewModelProvider.Factory {}
    return backStackEntries.value.asReversed().asSequence()
        .filter { it.destination.hasRoute<ConversationRoute>() && it.toRoute<ConversationRoute>().connectionId == connectionId }
        .mapNotNull { entry ->
            try {
                ViewModelProvider.create(entry.viewModelStore, none)["conversation", ConversationHolder::class].conversation
            } catch (_: Exception) {
                null
            }
        }
        .firstOrNull { it.agentId == agentId }
}

/** The agent connection's client as a conversation asks it: refusals become [ConversationApiException]. */
internal fun AgentSession.conversationRequest(agentId: String? = null): AgentRequest = { method, path, body, category ->
    try {
        if (method == "GET" && path == "/v0/config") configuration()
        else if (method == "GET" && agentId != null && (path.substringBefore('?').endsWith("/bootstrap") || "/messages?" in path)) {
            readChat(agentId) { client.send(method, path, body, category = category) }
        }
        else if (agentId != null && cloudOutbox != null && method == "POST" && (path.endsWith("/send") || path == "/v0/tasks" || path == "/v0/bots")) {
            val generation = chatGeneration
            client.send(method, path, body, category = category, onAsked = { checkChatWrite(generation) })
        }
        else client.send(method, path, body, category = category)
    } catch (e: AgentApiException) {
        throw ConversationApiException(e.status, e.code, e.message, e.body as? kotlinx.serialization.json.JsonObject)
    }
}

/** [conversationRequest] for a body already made as JSON bytes: a workspace file's upload. */
internal fun AgentSession.conversationBytesRequest(): com.slopus.happy.conversation.AgentBytesRequest = { method, path, body, _ ->
    try {
        client.sendBytes(method, path, body, mapOf("Content-Type" to "application/json"))
    } catch (e: AgentApiException) {
        throw ConversationApiException(e.status, e.code, e.message, e.body as? kotlinx.serialization.json.JsonObject)
    }
}

/** [conversationRequest] for a file's own bytes, with their type and range: an attachment's upload. */
internal fun AgentSession.conversationFileRequest(): com.slopus.happy.conversation.AgentFileRequest = { method, path, body, headers ->
    try {
        client.sendBytes(method, path, body, headers)
    } catch (e: AgentApiException) {
        throw ConversationApiException(e.status, e.code, e.message, e.body as? kotlinx.serialization.json.JsonObject)
    }
}

/**
 * [agentId]'s conversation as each of its holders has it
 * ([AgentSession.conversations]): the connection's requests, keeper, read and
 * references, laid out by the process's [typesetter]. Its [newTask] and the
 * rest are a new chat's, when its screen makes it.
 */
internal fun AgentSession.makeConversation(
    agentId: String,
    typesetter: RowTypesetter?,
    newTask: NewTask? = null,
    initialDraft: String = "",
    initialChoice: WorkChoice = WorkChoice(),
    /** A new chat is made at once as a draft task ([Conversation]'s `draftTask`). */
    draftTask: Boolean = false,
    created: () -> Unit = {},
): Conversation {
    val history = ChatReader(agentId)
    return Conversation(
        api = ConversationApi(
            bytesRequest = conversationBytesRequest(), request = conversationRequest(agentId), cloud = client.cloud, fileRequest = conversationFileRequest(),
            sendingDevice = { client.environment.sendingDeviceId },
            mentions = { client.conversationFeatures.value.mentions },
        ),
        signals = events.signalsFor(agentId, history::needsResync),
        initialRead = history::take,
        combinedHistory = { client.cloud && catalog.value.chatBootstrap },
        // No screen's or call's: a send or draft save in flight finishes after they go.
        scope = if (cloudOutbox != null) conversationScope else CoroutineScope(SupervisorJob() + Dispatchers.Default),
        outbox = cloudOutbox,
        cloudMetrics = cloudMetrics,
        deliveryPhase = phase.takeIf { cloudOutbox != null },
        deliveryGeneration = { chatGeneration },
        preloadCovers = history::coversGeneration,
        agentId = agentId,
        newTask = newTask,
        initialDraft = initialDraft,
        // The row that was tapped already had a name: the bar has it from the first frame.
        knownTitle = feed.value.title(agentId),
        initialChoice = initialChoice,
        makesBots = makesBots,
        draftTask = draftTask,
        privateTasks = { privateTasksAvailable.value },
        onTaskCreated = { answer ->
            created()
            answer["task"].obj?.let { upsertTask(it, answer["membership"].obj) }
            answer["bot"].obj?.let(::upsertBot)
        },
        keeper = conversationKeeper(agentId),
        typesetter = typesetter,
        read = ::markRead,
        references = references,
        hasSettingsPage = settingsPages(),
        cloudFiles = client.cloud,
        attachmentRoute = attachmentRoute,
        keepAttachment = { id, file -> media?.store?.keep(com.slopus.happy.conversation.KeptMedia.attachmentId(agentId, id), file) },
        here = ::isHere,
        preferences = modelPreferences,
        onStarted = ::recordStart,
        onStickerGone = stickers::refresh,
        address = { ChatAddress.of(catalog.value, agentId) },
        // The conversation's account, whichever is on screen when it sends.
        record = { event -> Analytics.record(event, com.slopus.happy.analytics.AnalyticsAccounts.of(this)) },
        grouped = toolCallsGrouped,
        thinking = thinkingShown,
        partials = { client.messagePartials },
        self = { catalog.value.userId },
        sent = {
            onUserMessage()
            sentToAgents.tryEmit(agentId)
            clearPushes(agentId, emptyList())
        },
        // An automaton's shows its replies alone from the first row; one found out later is switched by its screen.
        initialDisplay = if (newTask == null && automatonLookupNow(agentId) is com.slopus.happy.automata.AutomatonLookup.Found) com.slopus.happy.conversation.TranscriptDisplay.AutomatonReplies
            else com.slopus.happy.conversation.TranscriptDisplay.Full,
        automaton = { automatonLookupNow(agentId) is com.slopus.happy.automata.AutomatonLookup.Found },
    )
}

/** Which settings pages this connection has ([com.slopus.happy.ui.connection.SettingsLinks]): a link to any other reads as its words. */
internal fun AgentSession.settingsPages(): (String) -> Boolean {
    val cloud = com.slopus.happy.connection.HappyCloud.isServer(server)
    return { page -> com.slopus.happy.ui.connection.SettingsLinks.place(page, server, cloud) != null }
}

/** Where [agentId]'s newest history is kept, beside the connection's catalog and gone with it. */
internal fun AgentSession.conversationKeeper(agentId: String): ConversationKeeper = object : ConversationKeeper {
    override fun read(): JsonObject? = keptChat(agentId)
    override fun write(value: JsonObject) = keepChat(agentId, value)
}

/**
 * [agentId]'s chat read and kept with nobody looking ([com.slopus.happy.agent.ChatSync]): a
 * conversation of its own, never held, that reads only. It has no outbox, no drafts, no read
 * receipts and no live events: it opens from what the phone kept, asks the agent for what came
 * after, and keeps the result where its screen opens from. A screen that holds the chat by then
 * keeps its own copy, which is as new. True when it read the chat current within [timeoutMillis].
 */
internal suspend fun AgentSession.syncChat(agentId: String, timeoutMillis: Long = 45_000): Boolean {
    // Open on a screen or in a call: it follows the link itself.
    if (conversations.peek(agentId) != null) return true
    val job = kotlinx.coroutines.SupervisorJob()
    val kept = conversationKeeper(agentId)
    val conversation = Conversation(
        api = ConversationApi(
            bytesRequest = conversationBytesRequest(), request = conversationRequest(agentId), cloud = client.cloud, fileRequest = conversationFileRequest(),
            sendingDevice = { client.environment.sendingDeviceId },
            mentions = { client.conversationFeatures.value.mentions },
        ),
        signals = kotlinx.coroutines.flow.emptyFlow(),
        scope = CoroutineScope(job + Dispatchers.Default),
        agentId = agentId,
        keeper = object : ConversationKeeper {
            override fun read(): JsonObject? = kept.read()
            override fun write(value: JsonObject) { if (conversations.peek(agentId) == null) kept.write(value) }
        },
        read = { _, _ -> },
        cloudFiles = client.cloud,
        partials = { client.messagePartials },
        self = { catalog.value.userId },
        record = {},
        errorShown = { _, _ -> },
        pickers = false,
    )
    return try {
        conversation.start()
        val settled = kotlinx.coroutines.withTimeoutOrNull(timeoutMillis) {
            conversation.state.first { it.synced || (it.error != null && !it.syncing) }
        }
        settled?.synced == true
    } finally {
        // Closing keeps what was read; it is waited for, briefly, before the rest is let go.
        conversation.close()
        job.complete()
        kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { kotlinx.coroutines.withTimeoutOrNull(5_000) { job.join() } }
        job.cancel()
    }
}

/** The connection's journal as one conversation hears it: its own events, configuration and skill changes, and a resync on every (re)connect. */
internal fun Flow<AgentEvent>.signalsFor(agentId: String, needsResync: (AgentEvent) -> Boolean = { true }): Flow<ConversationSignal> = mapNotNull { event ->
    when {
        event.type == AgentEvent.HELLO -> if (needsResync(event)) ConversationSignal.Resync else null
        event.agentId == agentId -> ConversationSignal.Event(event.type, event.data)
        // The computer's configuration (its models) or a plugin's providers changed: every conversation's pickers follow.
        event.type == "config.updated" || event.type == Conversation.PLUGINS_CHANGED -> ConversationSignal.Event(event.type, event.data)
        // Its skills changed: a new chat's "/" list follows.
        event.type == Conversation.SKILLS_UPDATED -> ConversationSignal.Event(event.type, event.data)
        else -> null
    }
}

/**
 * The conversation a back stack entry shows, kept through recreation. A
 * new chat's ids, kind and name are saved, so after process death the same
 * chat comes back (and its task or bot, made again with the same ids, is the
 * same one); once made it opens as the chat it became. Left before its first
 * message, it is the connection's unsent work, which the next compose opens
 * as it was left (iOS's Store `unsent`).
 */
internal class ConversationHolder(
    private val session: AgentSession,
    route: ConversationRoute,
    private val saved: SavedStateHandle,
    /** Lays the rows' text out on the conversation's lane. */
    typesetter: Typesetter? = null,
) : ViewModel() {
    /** This screen's claim on the connection's one conversation of its agent, which a call may share. */
    val hold: HeldConversations.Hold
    val conversation: Conversation get() = hold.conversation
    private val task: NewTask?
    private var opened: TaskAccess? = null

    fun followTask(access: TaskAccess) {
        if (task != null || !access.opensAfter(opened)) return
        opened = access
        session.bringIn(access)?.let(conversation::waitForTask)
    }

    init {
        // A new chat that is not this entry's own yet takes the work left unsent, if any.
        val unsent = if (route.agentId == null && saved.get<String>(TASK) == null) session.unsentWork?.also { session.unsentWork = null } else null
        // A failed first creation has no row in the server catalog. Compose reopens it
        // with the same ids even after process death, so Retry/Discard stay reachable.
        val paused = if (route.agentId == null && saved.get<String>(TASK) == null && unsent == null) {
            session.cloudOutbox?.pending?.value?.firstOrNull { row ->
                row.task != null && session.feed.value.conversations.none { it.agentId == row.agentId }
            }
        } else null
        val drafts = paused?.draftTask ?: session.taskDraftsAvailable.value
        // Else, where new work is a draft task, the empty draft already in Recent: one, not one per compose.
        val reused = saved.get<String>(REUSED) ?: if (unsent == null && paused == null && drafts && route.agentId == null && saved.get<String>(TASK) == null) {
            session.catalog.value.emptyDraftAgent()?.also { saved[REUSED] = it }
        } else {
            null
        }
        task = if (route.agentId != null || reused != null) null else NewTask(
            saved.get<String>(TASK) ?: (unsent?.task?.taskId ?: paused?.task?.taskId ?: ConversationApi.clientId()).also { saved[TASK] = it },
            saved.get<String>(WORKSPACE) ?: (unsent?.task?.workspaceId ?: paused?.task?.workspaceId ?: ConversationApi.clientId()).also { saved[WORKSPACE] = it },
            saved.get<String>(AGENT) ?: (unsent?.task?.agentId ?: paused?.task?.agentId ?: ConversationApi.clientId()).also { saved[AGENT] = it },
            saved.get<String>(MUTATION) ?: (unsent?.task?.mutationId ?: paused?.task?.mutationId ?: ConversationApi.clientId()).also { saved[MUTATION] = it },
        )
        val choice = unsent?.choice ?: paused?.choice ?: WorkChoice(
            if (saved.get<String>(KIND) == WorkKind.Bot.name) WorkKind.Bot else WorkKind.Task,
            saved.get<String>(NAME).orEmpty(),
        )
        unsent?.let { setChoiceSaved(it.choice) }
        val agentId = route.agentId ?: reused ?: task!!.agentId
        // The one a call holds, or a send still on its way when this chat was last left (new work's first message
        // too): the same conversation, so it shows and never goes twice.
        hold = session.conversations.hold(agentId) {
            session.makeConversation(
                agentId,
                typesetter,
                newTask = task.takeIf { saved.get<Boolean>(CREATED) != true },
                initialDraft = unsent?.draft.orEmpty(),
                initialChoice = choice,
                draftTask = drafts,
                created = {
                    saved[CREATED] = true
                    // Made, it is home's to open now, not the next compose's.
                    if (session.unsentWork?.task?.agentId == agentId) session.unsentWork = null
                },
            )
        }
        saved.takePrefill(route.prefill)?.let(conversation::prefill)
    }

    /** Task or Bot and the name, kept with the entry as they are picked. */
    fun setChoice(choice: WorkChoice) {
        setChoiceSaved(choice)
        conversation.setChoice(choice)
    }

    private fun setChoiceSaved(choice: WorkChoice) {
        saved[KIND] = choice.kind.name
        saved[NAME] = choice.name
    }

    override fun onCleared() {
        val state = conversation.state.value
        val work = state.newWork
        // Left unmade, its first message on its way or not: the next compose opens it as it was.
        if (task != null && work != null && saved.get<Boolean>(CREATED) != true) {
            session.unsentWork = UnsentWork(task, work.choice, state.draft)
        }
        // Closed once nobody holds it, unless a send is in hand: then it finishes in this conversation (desktop 01659140).
        hold.release()
    }

    companion object {
        /** Changes each time a page holds its conversation and has composed: from then on [shownConversation] finds it. */
        val composed = MutableStateFlow(0)
        private const val TASK = "taskId"
        private const val WORKSPACE = "workspaceId"
        private const val AGENT = "agentId"
        private const val MUTATION = "mutationId"
        private const val CREATED = "created"
        private const val KIND = "kind"
        private const val NAME = "name"
        private const val REUSED = "reusedDraft"
    }
}

/**
 * A route's prefill the first time this back stack entry asks for it, and
 * null ever after: a rotation or a return from process death keeps the
 * draft the person has been editing instead of writing the prompt again.
 */
internal fun SavedStateHandle.takePrefill(prefill: String?): String? {
    if (prefill == null || get<Boolean>(PREFILLED) == true) return null
    this[PREFILLED] = true
    return prefill
}

private const val PREFILLED = "prefilled"

/** `chat_failure_shown` for [row], a Happy Agent conversation's, once per message while fresh. */
private fun failureShown(row: ConversationRow.Failure, address: ChatAddress) {
    val event = AnalyticsEvent.ChatFailureShown(FailureKind.of(row.kind), ProviderKind.of(row.providerType), row.pool, address.target, SessionClient.HappyAgent, ProviderErrorCode.of(row.providerErrorCode))
    Analytics.failureShown(row.messageId, row.createdAt, event)
}

/**
 * An agent connection's link as its chats' headers say it. No link is ever
 * offline: one not connected is asked again until it is, so it is
 * connecting, whatever kept it away (a computer that didn't answer, a
 * pairing to redo: home says those in words of its own). Hello ends
 * connecting; each screen's P0 then decides whether it is catching up.
 * A [draining] daemon is restarting, through the reconnect as its process
 * goes, until a new hello says otherwise ([AgentSession.draining][com.slopus.happy.agent.AgentSession.draining]).
 */
internal fun AgentLinkStatus?.linkState(syncing: Boolean, network: Boolean, draining: Boolean = false): LinkState = when {
    !network -> LinkState.WaitingForNetwork
    draining -> LinkState.Restarting
    this != null && this != AgentLinkStatus.Connected -> LinkState.Connecting
    syncing -> LinkState.Syncing
    else -> LinkState.Online
}

/** A chat finishes P0 when its own history lands, independently of home's bootstrap or P2. */
internal fun AgentLinkStatus?.conversationLinkState(state: ConversationState, network: Boolean, draining: Boolean = false): LinkState =
    linkState(syncing = state.syncing || (state.created && (!state.loaded || state.error != null)), network = network, draining = draining)

/** Where a conversation stands on its page: alone, or in the sidebar of its task's [content], [beside] it or over it, which [onBack] shuts. The content has [sent] it something that often ([ConversationScreen]). */
internal class ConversationPlace(val onBack: () -> Unit, val content: com.slopus.happy.content.ContentTask? = null, val beside: Boolean = false, val sent: Int = 0)

@Composable
private fun ConversationEntry(graph: AppGraph, nav: NavHostController, route: ConversationRoute, entry: androidx.navigation.NavBackStackEntry, place: ConversationPlace) {
    // The same for as long as it is composed, so nothing of the chat is made again as its place changes.
    val placed by rememberUpdatedState(place)
    val onBack = remember { { placed.onBack() } }
    val content = place.content
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    if (session == null) {
        AgentPageScreen(
            AgentPageState(route.agentId.orEmpty(), reading = false, error = stringResource(R.string.conversation_unavailable)),
            AgentPageActions(onBack = onBack),
        )
        return
    }
    val typesetter = Typesetter.of(LocalContext.current)
    // Before the conversation's lane lays out its first rows, which it draws ahead in these colours.
    typesetter.reportPalette(ProsePalette.of(HappyTheme.colors))
    val bubbles by graph.alwaysBubbles.enabled.collectAsStateWithLifecycle()
    typesetter.bubbles = bubbles
    typesetter.faced = remember(session, route.agentId) { route.agentId?.let { session.catalog.value.chiefOfStaff(it) } != null }
    com.slopus.happy.ui.references.ProvideReferenceWords(session.references)
    val holder = viewModel(key = "conversation") { ConversationHolder(session, route, createSavedStateHandle(), typesetter) }
    val conversation = holder.conversation
    // The Chief of Staff's own picture is beside its bubbles, on a screen wide enough.
    val chief by remember(session, conversation) { session.catalog.map { it.chiefOfStaff(conversation.agentId) }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(session.catalog.value.chiefOfStaff(conversation.agentId))
    val face = remember(chief) {
        chief?.let { bot -> com.slopus.happy.ui.connection.chiefFace(com.slopus.happy.agent.EntityIcon.bot(bot)) }
    }
    com.slopus.happy.ui.components.StartedEffect(conversation) {
        holder.hold.observe(true)
        try { kotlinx.coroutines.awaitCancellation() } finally { holder.hold.observe(false) }
    }
    val state by conversation.state.collectAsStateWithLifecycle()
    com.slopus.happy.diagnostics.TimingMark("chat.rows", state.rows.isNotEmpty())
    com.slopus.happy.diagnostics.TimingMark("chat.current", state.synced)
    // The model label warns as its account runs low, so the readings are followed while the chat shows.
    com.slopus.happy.ui.components.StartedEffect(session) {
        val following = session.usage.follow()
        try { kotlinx.coroutines.awaitCancellation() } finally { following.close() }
    }
    val usage by session.usage.usage.collectAsStateWithLifecycle()
    val status by session.status.collectAsStateWithLifecycle()
    val draining by session.draining.collectAsStateWithLifecycle()
    val settings by graph.settings.settings.collectAsStateWithLifecycle()
    DisposableEffect(holder) {
        ConversationHolder.composed.update { it + 1 }
        onDispose { holder.hold.show(false) }
    }
    // A link in this chat browses through this chat's agent's workspace (iOS's openBrowser(session:agentID:)).
    val context = LocalContext.current
    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
    val network by remember(context) { context.networkPath() }.collectAsStateWithLifecycle(initialValue = true)
    val link = rememberShownLinkState(status.conversationLinkState(state, network, draining))
    val computer = computerName(graph, route.connectionId)
    // A name a message wrote, or a Happy URL, opens what it names here.
    val happyLinks = com.slopus.happy.ui.connection.LocalHappyLinks.current
    val scope = rememberCoroutineScope()
    val references = remember(nav, session, happyLinks) { com.slopus.happy.ui.references.ReferenceOpener(nav, route.connectionId, session.references, happyLinks, session::isHere) }
    val dark = HappyTheme.colors.dark
    val links = remember(nav, computer, dark, conversation.agentId, references) {
        LinkOpener.agent(context, computer, dark, app = { url ->
            com.slopus.happy.ui.files.openContextLink(url, session.client.cloud, route.connectionId, conversation.agentId) { nav.navigate(it) } || references.open(url)
        }, opens = references::opens) { url -> nav.openBrowser(route.connectionId, url, conversation.agentId) }
    }
    val kept = rememberKeptMedia(graph, session, conversation.agentId)
    // An older computer's pictures for artifact cards without a still, read whole as the artifact lists do.
    val thumbnails = remember(session) { ArtifactThumbnails(ArtifactClient(session.client), scope) }
    // A team's role writes content; the Chief of Staff too, each member's own conversation with it.
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val roleCanSend = permissions.allows(Permission.CONTENT_WRITE)
    // Whom "@" can mention: the bootstrap's teammates (Happy Agent in team mode, Happy Cloud), kept offline.
    val people by remember(session) { session.team.users.map { it.values.toList() } }.collectAsStateWithLifecycle(session.team.users.value.values.toList())
    val self by remember(session) { session.catalog.map { it.userId }.distinctUntilChanged() }.collectAsStateWithLifecycle(session.catalog.value.userId)
    // Still a draft task: private, its agent unstarted, until its first message publishes it.
    val draft by remember(session, conversation) { session.catalog.map { it.isDraft(conversation.agentId) }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(session.catalog.value.isDraft(conversation.agentId))
    // The task this chat is, as the catalog has it: a draft opened empty is new work still, Private as the
    // computer has it; a private one deleted for good (its owner elsewhere, or its timer) closes the chat.
    val taskJson by remember(session, conversation) { session.catalog.map { it.taskOf(conversation.agentId) }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(session.catalog.value.taskOf(conversation.agentId))
    LaunchedEffect(conversation, taskJson, content != null) {
        // A draft with content is no new work: it is asked about as it stands.
        if (content != null) return@LaunchedEffect
        val known = taskJson
        conversation.followDraft(known?.string("id"), known?.let { session.catalog.value.isDraft(conversation.agentId) }, session.catalog.value.isPrivate(known))
    }
    val wasPrivate = remember(conversation) { booleanArrayOf(false) }
    // Closed once it is on top again: its agent page over it goes first.
    val top by nav.currentBackStackEntryAsState()
    LaunchedEffect(taskJson, top?.id) {
        if (session.catalog.value.isPrivate(taskJson)) wasPrivate[0] = true
        else if (taskJson == null && wasPrivate[0] && top?.id == entry.id) {
            wasPrivate[0] = false
            onBack()
        }
    }
    // Its first message on its way, new work is a thread like any other: Back passes the list it was picked from.
    LaunchedEffect(state.rows.isNotEmpty()) { if (state.rows.isNotEmpty()) nav.newTabUnder(entry)?.passOnBack() }
    // Pipelines uninstalled for the account: a run's card is only read, opening nothing.
    val spacesAvailable by session.spacesAvailable.collectAsStateWithLifecycle()
    val pipelinesOff by session.pipelinesTurnedOff.collectAsStateWithLifecycle()
    // Opened from anywhere, its task takes the person in (TaskAccess): one they left joins them again, an
    // archived one theirs to restore comes back and joins them, one being archived is asked again once that ends.
    // Each is asked for once, so one the server refuses isn't asked again whenever the catalog moves.
    val task by remember(session, conversation) { session.taskAccess(conversation.agentId) }.collectAsStateWithLifecycle(null)
    LaunchedEffect(holder, task) { task?.let(holder::followTask) }
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    FocusRequests(entry, route.messageId, features.messageWindow) { id -> conversation.goTo(id) }
    val you = stringResource(R.string.messaging_you)
    val someone = stringResource(R.string.messaging_someone)
    val pins = remember(session, conversation) { agentPins(session, conversation.agentId) }
    if (features.pins) LaunchedEffect(pins) { pins.follow() }
    val pinList by pins.pins.collectAsStateWithLifecycle()
    val setPinned: (String, Boolean) -> Unit = { id, pinned ->
        scope.launch {
            try {
                pins.setPinned(id, pinned)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                conversation.alert(if (com.slopus.happy.conversation.PinBoard.tooMany(e)) com.slopus.happy.conversation.Problem.TooManyPins else com.slopus.happy.conversation.Problem.Unknown)
            }
        }
    }
    val typing = remember(session, conversation) { agentTyping(session, conversation.agentId, scope) }
    if (features.typing) LaunchedEffect(typing) { typing.follow() }
    val typers by typing.typing.collectAsStateWithLifecycle()
    val receiptBoard = remember(session, conversation) { agentReceipts(session, conversation.agentId) }
    val receipts = rememberReceipts(receiptBoard, features.readReceipts, state.rows)
    var readsOf by remember(conversation) { mutableStateOf<String?>(null) }
    // The server's home cards, on new work only: an action starts its card as a new task, which opens in this chat's place.
    val homeCards by session.homeCards.cards.collectAsStateWithLifecycle()
    var startingCard by remember(conversation) { mutableStateOf<String?>(null) }
    var cardProblem by remember(conversation) { mutableStateOf<com.slopus.happy.conversation.Problem?>(null) }
    // Each card's task id, so a start tapped again after a lost answer is the same task.
    val cardTasks = remember(conversation) { HashMap<String, String>() }
    val startCard: (com.slopus.happy.agent.HomeCard) -> Unit = { card ->
        if (startingCard == null) {
            startingCard = card.id
            scope.launch {
                try {
                    val (mode, device) = conversation.cardStart() ?: throw IllegalStateException("No model is set up on this computer.")
                    val taskId = cardTasks.getOrPut(card.id) { ConversationApi.clientId() }
                    val started = session.homeCards.start(card.id, mode.json(), taskId, device)
                    started.answer["task"].obj?.let { session.upsertTask(it, started.answer["membership"].obj) }
                    if (nav.currentBackStackEntry === entry) nav.openConversationInPlace(route.connectionId, started.agentId)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    android.util.Log.w("HomeCards", "Couldn't start card ${card.id}: ${e.javaClass.simpleName} ${e.message.orEmpty()}")
                    cardProblem = Conversation.describe(e)
                } finally {
                    startingCard = null
                }
            }
        }
    }
    // The server's GenUI forms (health's `genuiForms`): its own wait in the tray over the composer, and a call
    // that raised one shows its record line in place of the inline card or question. Off, nothing changes.
    val formsOn by session.genuiForms.on.collectAsStateWithLifecycle()
    val formsAgent = conversation.agentId.takeIf { formsOn && it.isNotEmpty() }
    if (formsAgent != null) LaunchedEffect(session, formsAgent) { session.genuiForms.watch(formsAgent) }
    val allForms by session.genuiForms.forms.collectAsStateWithLifecycle()
    val formsHere = remember(allForms, formsAgent) { if (formsAgent == null) emptyList() else allForms.filter { it.agentId == formsAgent } }
    val formsPending = remember(formsHere, formsAgent) { if (formsAgent == null) emptyList() else com.slopus.happy.forms.FormOrder.pending(formsHere, formsAgent) }
    val formTray = remember(session, conversation) {
        com.slopus.happy.ui.forms.FormTrayState(session.genuiForms.source { formDevice(graph) })
    }
    // A bot's conversation is headed by the bot's name, as its row is, renamed as the bot is.
    val botName by remember(session, conversation) { session.feed.map { it.botName(conversation.agentId) }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(session.feed.value.botName(conversation.agentId))
    val shownState = remember(state, formsHere, formsAgent, botName) {
        val named = if (state.botName == botName) state else state.copy(botName = botName)
        if (formsAgent == null) {
            named
        } else {
            val byCall = com.slopus.happy.forms.FormRows.byCall(formsHere)
            named.copy(
                rows = com.slopus.happy.forms.FormRows.replace(named.rows, byCall),
                question = named.question?.takeUnless { com.slopus.happy.forms.FormRows.raised(it.id, byCall) },
            )
        }
    }
    val memberName = remember(session, someone) { { id: String -> session.team.users.value[id]?.name?.takeIf(String::isNotBlank) ?: someone } }
    // A message picked to be forwarded here, or the one the next answers, waits over the composer and goes with the next send.
    val messaging = session.messaging
    val attachedKey = com.slopus.happy.messaging.MessagingSource.agentDraft(conversation.agentId)
    val takeForward = { messaging?.drafts?.forwards?.value?.get(attachedKey)?.takeIf { features.agentForwards } }
    val takeReply = { messaging?.drafts?.answers?.value?.get(attachedKey)?.takeIf { features.agentReplies } }
    val asks = messaging?.let { rememberAttachedAsks(it, attachedKey) } ?: 0
    val forwarding = messaging?.takeIf { features.agentForwards }?.let { rememberForwarding(session, it, attachedKey, people, someone, asks) }
    val replying = messaging?.takeIf { features.agentReplies }?.let { rememberReplying(session, conversation, it, attachedKey, people, someone, asks) }
    // Where the composer stands (ConversationScreen's own terms), Reply is offered.
    val writes by rememberUpdatedState(roleCanSend && task?.writable != false && (state.canSend || task?.writable == true && state.agent?.archived == true))
    com.slopus.happy.ui.share.ShareBack(nav, entry)
    val shared = com.slopus.happy.ui.share.rememberSharedIn(entry)
    com.slopus.happy.ui.share.SharedWords(session, conversation)
    val joinedChannels by (session.messaging?.list ?: NoChannels).collectAsStateWithLifecycle()
    val channelNames = remember(joinedChannels) { joinedChannels.channels.mapNotNull { joined -> joined.channel.name?.let { joined.id to it } }.toMap() }
    // The conversations messages were forwarded from, named as this reader may see them; read once each.
    val origins = remember(state.rows) { state.rows.mapNotNull { (it as? ConversationRow.User)?.forwardedFrom?.origin }.distinct() }
    val originNames = if (origins.isEmpty()) null else session.references.references.collectAsStateWithLifecycle().value
    LaunchedEffect(origins) { session.references.readOrigins(origins) }
    // It can't be read: whether its task is theirs still, which closes the page if not.
    if (content != null) LaunchedEffect(session, content.agentId, state.error) { if (state.error != null) session.contents?.check(content.agentId) }
    val automaton = com.slopus.happy.ui.automata.rememberAutomatonChat(
        session, conversation, state, exists = route.agentId != null, network = network,
        onOpenWeb = { url -> nav.openBrowser(route.connectionId, url, conversation.agentId) },
    )
    // A widget an agent presented draws live from the server's widgets, where it keeps them.
    val widgetHost = rememberWidgetHost(graph, session, nav, route.connectionId, conversation.agentId)
    val stickers = com.slopus.happy.ui.stickers.rememberStickersUi(session, nav) { sticker ->
        typing.stop()
        val reply = takeReply()
        conversation.sendSticker(sticker, reply)
        if (reply != null) messaging?.drafts?.answer(attachedKey, null)
    }
    // A command's artwork is read and kept as the agent's other pictures are.
    ProvideLinks(links) { androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides session.pictures, com.slopus.happy.ui.messaging.LocalChannelAgent provides com.slopus.happy.ui.messaging.rememberChannelAgent(session), LocalConversationFeatures provides features, com.slopus.happy.ui.autocomplete.LocalMentionPlaces provides session.mentionPlaces, com.slopus.happy.ui.autocomplete.LocalLinksHere provides com.slopus.happy.ui.autocomplete.rememberLinksHere(session), com.slopus.happy.ui.stickers.LocalStickers provides stickers, com.slopus.happy.ui.stickers.LocalStickerArt provides session.stickerArt, com.slopus.happy.ui.widgets.LocalWidgetHost provides widgetHost) { com.slopus.happy.ui.references.ProvideBusyLinks(references, session.references) {
        ConversationScreen(
            state = shownState,
            about = content?.let { com.slopus.happy.ui.content.contentAbout(it) },
            beside = place.beside,
            sent = place.sent,
            opensAttach = route.attach,
            roleCanSend = roleCanSend,
            // Opened at a message, it opens there and not where the reader left it.
            place = remember(conversation) { if (route.messageId == null) TranscriptPlace(session.scrollPlaces, conversation.agentId) else null },
            viewers = {
                ViewersSlot(session, ViewerTarget.agent(conversation.agentId))
                com.slopus.happy.ui.shares.AutomatonBarActions(session, conversation.agentId)
            },
            receipts = receipts,
            typing = remember(typers, you, someone) { typers.map { reactorNames(session, you, someone)(com.slopus.happy.conversation.Reactor(false, it)) } },
            pinned = { PinnedBar(pinList, remember(conversation, you, someone) { PinActions({ id -> if (features.messageWindow) conversation.goTo(id) }, pinAuthors(session, you, someone)) }) },
            people = people,
            self = self,
            draft = draft,
            task = task,
            privateTask = session.catalog.value.isPrivate(taskJson),
            homeCards = if (route.agentId == null || state.newWork != null) HomeCardsShown(homeCards, startingCard, startCard) else null,
            formTray = { if (formsAgent != null) com.slopus.happy.ui.forms.FormTray(formsPending, formTray) },
            opensKeyboard = route.keyboard,
            forwarding = forwarding,
            replying = replying,
            shared = shared,
            channelNames = channelNames,
            origins = originNames,
            link = link,
            usage = usage,
            onRefreshUsage = session.usage::refresh,
            automaton = automaton.pane,
            deciding = automaton.deciding,
            onDecide = automaton.onDecide,
            bubbleColor = settings.userMessageBubbleColor,
            bubbles = bubbles,
            face = face,
            actions = remember(conversation, nav, kept, pipelinesOff, spacesAvailable, features.reactions, features.typing, features.agentForwards, features.agentReplies, messaging, you, someone) {
                // What waited over the composer went with the send.
                val went = { forward: com.slopus.happy.messaging.PendingForward?, reply: com.slopus.happy.conversation.RepliedMessage?, sent: Boolean ->
                    if (sent && forward != null) messaging?.drafts?.forward(attachedKey, null)
                    if (sent && reply != null) messaging?.drafts?.answer(attachedKey, null)
                }
                val typed: (String) -> Unit = if (features.typing) typing::typed else { _ -> }
                ConversationScreenActions(
                    onBack = onBack,
                    onDetails = { nav.navigate(ConversationDetailsRoute(route.connectionId, conversation.agentId)) },
                    onDraftChange = { words ->
                        conversation.setDraft(words)
                        typed(words)
                    },
                    onSubmit = if (session.cloudOutbox == null) null else { words, attachments, pending, request ->
                        typing.stop()
                        val forward = takeForward()
                        val reply = takeReply()
                        conversation.submit(words, attachments, pending, request.takeIf { forward == null }, forward, reply).also { went(forward, reply, it) }
                    },
                    onSend = { words, attachments ->
                        typing.stop()
                        val forward = takeForward()
                        val reply = takeReply()
                        conversation.send(words, attachments, forward = forward, replyTo = reply).also { went(forward, reply, it) }
                    },
                    onSuggestion = { words -> conversation.send(words) },
                    onSendPending = { words, attachments, pending ->
                        typing.stop()
                        val forward = takeForward()
                        val reply = takeReply()
                        conversation.send(words, attachments, pending, forward = forward, replyTo = reply).also { went(forward, reply, it) }
                    },
                    onOpenForwarded = { from ->
                        from.place?.let { nav.openMessage(route.connectionId, it) }
                    },
                    swipeReply = if (!features.agentReplies || messaging == null) null else { messageId ->
                        if (writes && messageId in conversation.state.value.answerable) ({ replyTo(session, conversation, messageId, scope) }) else null
                    },
                    onOpenReply = { messageId -> conversation.goTo(messageId, quietly = true) },
                    onModeChange = conversation::setMode,
                    onStop = conversation::stop,
                    onRetrySend = conversation::retrySend,
                    onDiscardSend = conversation::discardSend,
                    uploads = conversation.uploads,
                    onRemovePicture = conversation::removePicture,
                    onRetryFailure = conversation::retryFailure,
                    onFailureShown = { row -> failureShown(row, ChatAddress.of(session.catalog.value, conversation.agentId)) },
                    onAnswer = conversation::answer,
                    onLoadOlder = { retry -> conversation.loadOlder(retry) },
                    onLoadNewer = conversation::loadNewer,
                    onJumpToLatest = conversation::jumpToLatest,
                    messageExtras = { messageId, own ->
                        val link = if (LocalConversationFeatures.current.messageWindow) copyLinkAction(HappyLink.Message(HappyLink.MessagePlace.Agent(conversation.agentId), messageId), ConversationScreenTags.MENU_COPY_LINK) else null
                        val share = if (LocalConversationFeatures.current.messageWindow) shareMessageAction(HappyLink.Message(HappyLink.MessagePlace.Agent(conversation.agentId), messageId), ConversationScreenTags.MENU_SHARE) else null
                        val reply = replyMessageAction(session, conversation, messageId, writes, scope)
                        val forward = forwardMessageAction(session, conversation, messageId, memberName, scope)
                        val pin = pinAction(messageId, pinList, ConversationScreenTags.MENU_PIN, setPinned)
                        val info = receiptsInfo(receiptBoard, messageId, own) { readsOf = it }
                        val reactions = liftReactions(messageId, conversation::reactionsOf, conversation::toggleReaction)
                        if (reply == null && forward == null && link == null && pin == null && info == null && reactions == null) null else com.slopus.happy.ui.chat.LiftExtras(listOfNotNull(reply, forward, share ?: link, pin, info), reactions)
                    },
                    cardMenu = { messageId ->
                        val reply = replyMessageAction(session, conversation, messageId, writes, scope)
                        val forward = forwardMessageAction(session, conversation, messageId, memberName, scope)
                        val share = if (forward != null && LocalConversationFeatures.current.messageWindow) shareMessageAction(HappyLink.Message(HappyLink.MessagePlace.Agent(conversation.agentId), messageId), ConversationScreenTags.MENU_SHARE) else null
                        listOfNotNull(reply, forward, share)
                    },
                    onOwnShown = receiptBoard::show,
                    reactions = if (features.reactions) ReactionActions(conversation::toggleReaction, reactorNames(session, you, someone)) else null,
                    onOpenArtifact = { row -> nav.openArtifact(route.connectionId, row.ref) },
                    onOpenSpace = if (!spacesAvailable) null else { result ->
                        nav.openSpace(com.slopus.happy.ui.spaces.SpaceRoute(route.connectionId, result.id, result.preview))
                    },
                    onOpenLink = { shown ->
                        when (val link = shown.link) {
                            is com.slopus.happy.links.PlaceLink.Computer -> nav.openComputerLink(route.connectionId, link, conversation.agentId, shown.computerName)
                            is com.slopus.happy.links.PlaceLink.Web -> uriHandler.openUri(link.url)
                            com.slopus.happy.links.PlaceLink.Unknown -> Unit
                        }
                    },
                    genUi = GenUiInline(
                        session.client, conversation.agentId,
                        onMessage = { words -> conversation.send(words) },
                        onOpenWeb = { url -> nav.openBrowser(route.connectionId, url, conversation.agentId) },
                        plugins = session.pluginsAvailable,
                        onOpenPlugin = { plugin, submit -> nav.openPlugin(route.connectionId, plugin.id, submit, plugin.installationId) },
                        onOpenBilling = { nav.openBilling(graph, route.connectionId, scope) },
                        conversations = session.conversations,
                        onOpenLink = references::open,
                        opensLink = references::opens,
                        links = session.links?.on ?: kotlinx.coroutines.flow.MutableStateFlow(false),
                        onOpenComputer = { link -> nav.openComputerLink(route.connectionId, link, conversation.agentId) },
                    ),
                    artifactCovers = session.feedCovers,
                    artifactThumbnails = thumbnails,
                    onRetryLoad = conversation::retryLoad,
                    loadMedia = conversation::media,
                    // A recording streams a range at a time, as iOS's MediaStream asks.
                    loadMediaRange = { ref, range ->
                        session.client.send(
                            "GET",
                            ConversationApi.mediaPath(conversation.agentId, ref),
                            headers = mapOf("Range" to "bytes=${range.first}-${range.last}"),
                            category = ref.category,
                        )
                    },
                    kept = kept,
                    onVisible = holder.hold::show,
                    onChoiceChange = holder::setChoice,
                    onCommand = conversation::runCommand,
                    onToggleTurn = conversation::toggleTurn,
                    onToggleMessage = conversation::toggleMessage,
                    onOpenTool = { callId ->
                        scope.launch {
                            val messageId = conversation.toolCall(callId)?.detailMessageId
                            if (nav.currentBackStackEntry == entry) {
                                nav.navigate(ToolCallRoute(route.connectionId, conversation.agentId, callId, detailMessageId = messageId))
                            }
                        }
                    },
                    onOpenPipelineRun = if (pipelinesOff) null else ({ notice -> nav.navigate(PipelineRunRoute(route.connectionId, notice.runId, notice.pipelineName)) }),
                    workspace = if (session.client.cloud) null else session::workspaceSource,
                    // Settings' Report an Issue, prefilled with where the message was and why it failed.
                    onReportUndisplayable = { row ->
                        val url = com.slopus.happy.conversation.UndisplayableReport.url(session.server, conversation.agentId, row, com.slopus.happy.BuildConfig.VERSION_NAME)
                        com.slopus.happy.ui.settings.openExternalUrl(uriHandler, url)
                    },
                    // The values typed into a secret go in this one request to the computer and nowhere else.
                    secrets = SecretRequestActions(
                        secrets = { ConversationApi(session.conversationRequest()).secrets() },
                        create = { id, description, values -> ConversationApi(session.conversationRequest()).createSecret(id, description, values) },
                    ),
                )
            },
        )
    } } }
    readsOf?.let { messageId ->
        ReadBySheet(receiptBoard, messageId, remember(session, you, someone) { val names = reactorNames(session, you, someone); { id: String -> names(com.slopus.happy.conversation.Reactor(false, id)) } }) { readsOf = null }
    }
    cardProblem?.let { problem ->
        HappyAlert(
            Alert(stringResource(R.string.home_cards_start_failed), problemText(problem), listOf(AlertButton(stringResource(R.string.common_ok)))),
            onDismiss = { cardProblem = null },
        )
    }
    state.alert?.let { problemText(it) }?.let {
        val title = stringResource(R.string.common_error)
        val ok = stringResource(R.string.common_ok)
        HappyAlert(Alert(title, it, listOf(AlertButton(ok))), onDismiss = conversation::dismissAlert)
    }
}

private val NoChannels = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.messaging.MessagingList(available = false, loaded = true))

/** Counts each time something was just put over the composer under [key], which brings it the focus. */
@Composable
private fun rememberAttachedAsks(messaging: com.slopus.happy.messaging.MessagingSource, key: String): Int {
    var asks by remember(key) { mutableIntStateOf(0) }
    LaunchedEffect(messaging, key) {
        messaging.composing.collect { if (it == key) { asks++; messaging.composing.compareAndSet(it, null) } }
    }
    return asks
}

/** The message the next one to [conversation] answers, waiting under [key], as its bar reads it; null for none. */
@Composable
private fun rememberReplying(
    session: AgentSession, conversation: Conversation, messaging: com.slopus.happy.messaging.MessagingSource, key: String,
    people: List<com.slopus.happy.agent.TeamUser>, someone: String, asks: Int,
): AttachedShown? {
    val answers by messaging.drafts.answers.collectAsStateWithLifecycle()
    val answer = answers[key] ?: return null
    val references by session.references.references.collectAsStateWithLifecycle()
    val names = remember(people) { people.associate { it.id to it.name } }
    val agentName = com.slopus.happy.ui.messaging.rememberChannelAgent(session).name
    val quote = remember(answer, names, references, someone, agentName) {
        answer.quote(conversation.agentId, references).named(answer.from, agentName) { id -> names[id]?.takeIf(String::isNotBlank) ?: someone }
    }
    return AttachedShown(
        com.slopus.happy.ui.messaging.ComposerAttached(com.slopus.happy.ui.messaging.ComposerAttached.Kind.Reply, quote),
        loadPicture = conversation::media,
        asks = asks,
        onCancel = { messaging.drafts.answer(key, null) },
    )
}

/** The forward waiting over an agent's composer under [key], as its bar reads it; null for none. */
@Composable
private fun rememberForwarding(session: AgentSession, messaging: com.slopus.happy.messaging.MessagingSource, key: String, people: List<com.slopus.happy.agent.TeamUser>, someone: String, asks: Int): AttachedShown? {
    val forwards by messaging.drafts.forwards.collectAsStateWithLifecycle()
    val forward = forwards[key] ?: return null
    val names = remember(people) { people.associate { it.id to it.name } }
    val nameOf = { id: String -> names[id]?.takeIf(String::isNotBlank) ?: someone }
    val agentName = com.slopus.happy.ui.messaging.rememberChannelAgent(session).name
    val author = forwardedName(com.slopus.happy.ui.messaging.forwardedLine(forward.from, nameOf, agentName = agentName) { null })
    val picture = com.slopus.happy.ui.messaging.barFile(forward.message)
    val media = remember(session, forward.source) {
        messaging.files?.let { files ->
            com.slopus.happy.ui.messaging.MessagingMediaAccess(forward.message.channelId, session.connectionId, session.pictureQueue) { digest, variant, range -> session.forwardedFile(files, forward.source, digest, variant, range) }
        }
    }
    return AttachedShown(
        com.slopus.happy.ui.messaging.ComposerAttached(
            com.slopus.happy.ui.messaging.ComposerAttached.Kind.Forward,
            com.slopus.happy.ui.messaging.replyQuote(forward.message.id, forward.message, nameOf, null, agentName, { com.slopus.happy.ui.messaging.barPicture(it) }).copy(author = author),
        ),
        loadPicture = if (media == null || picture == null) null else { _ -> media.thumbnail(picture) ?: throw IllegalStateException("No preview") },
        asks = asks,
        onCancel = { messaging.drafts.forward(key, null) },
    )
}

/**
 * Finds the connection's Chief of Staff ([ConversationApi.chiefOfStaffAgentId])
 * and opens its chat in this screen's place. Until then the bar says
 * "Chief of Staff" over a spinner; offline, or with no chief on the
 * computer, it says so with Retry, and never opens another chat.
 */
@Composable
internal fun ChiefOfStaffEntry(nav: NavHostController, entry: NavBackStackEntry, api: ConversationApi?, chief: String? = null) {
    val route = entry.toRoute<ChiefOfStaffRoute>()
    val missing = stringResource(R.string.conversation_chief_missing)
    val unavailable = stringResource(R.string.conversation_unavailable)
    var attempt by rememberSaveable { mutableIntStateOf(0) }
    val resources = LocalResources.current
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(entry, api, attempt) {
        // The exit animation can compose an entry again after it was popped.
        if (nav.backStackEntries.value.none { it === entry }) return@LaunchedEffect
        problem = null
        if (api == null) {
            problem = unavailable
            return@LaunchedEffect
        }
        val agentId = try {
            api.chiefOfStaffAgentId()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            problem = resources.problemText(Conversation.describe(e))
            return@LaunchedEffect
        }
        if (agentId == null) {
            problem = missing
            return@LaunchedEffect
        }
        // Retained pages may still run after Back or under another page. Wait
        // for this entry to be visible again; a popped entry never resumes.
        entry.lifecycle.withResumed {
            if (nav.currentBackStackEntry === entry) {
                nav.navigate(ConversationRoute(route.connectionId, agentId, route.prefix)) {
                    popUpTo(entry.destination.id) { inclusive = true }
                }
            }
        }
    }
    ChiefOfStaffScreen(problem, onRetry = { attempt++ }, onBack = {
        if (nav.currentBackStackEntry === entry) nav.popBackStack()
    }, name = chief)
}

/** [agentId]'s presented media, read into the connection's library once and kept (iOS ba7b68346); null where the session keeps nothing. */
@Composable
internal fun rememberKeptMedia(graph: AppGraph, session: AgentSession, agentId: String): KeptMedia? {
    val scope = rememberCoroutineScope()
    return remember(session, agentId) {
        session.media?.let { library ->
            KeptMedia(
                library = library,
                agentId = agentId,
                range = { ref, span ->
                    session.client.send(
                        "GET",
                        ConversationApi.mediaPath(agentId, ref),
                        headers = if (ref.imageBlob != null) emptyMap() else mapOf("Range" to MediaPiece.header(span)),
                        category = ref.category,
                    )
                },
                rules = graph.mediaAutoDownload.rules,
                scope = scope,
                queue = session.pictureQueue,
            )
        }
    }
}

/** This phone, as a form's answer names it for the audit: its installation ID, the app's version and its model. Read off the main thread. */
private fun formDevice(graph: AppGraph) = com.slopus.happy.forms.FormDevice(
    deviceId = graph.installationId.getOrCreate(),
    platform = "android",
    appVersion = com.slopus.happy.BuildConfig.VERSION_NAME,
    name = android.os.Build.MODEL,
)
