package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFamily
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.botCanRename
import com.slopus.happy.agent.botEditable
import com.slopus.happy.agent.string
import com.slopus.happy.agent.isArchived
import com.slopus.happy.agent.chiefOfStaffName
import com.slopus.happy.conversation.AgentDetail
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ModeCatalog
import com.slopus.happy.conversation.Problem
import com.slopus.happy.conversation.Shared
import com.slopus.happy.conversation.SharedFeed
import com.slopus.happy.ui.artifacts.openBrowser
import com.slopus.happy.ui.artifacts.computerName
import com.slopus.happy.ui.browser.LinkOpener
import com.slopus.happy.ui.browser.ProvideLinks
import com.slopus.happy.ui.connection.LocalAgentPictures
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What the agent page reads of the computer, kept through recreation (iOS's
 * `SessionDetailFeed` and `SharedFeed`): the bootstrap, read at once and
 * again as the agent's events come (a moment after the first, then at
 * most every two seconds while they keep coming, as a working agent
 * streams many); history's shared media and links, a page at a time as the
 * page asks; and the computer's model catalog, once, for the models' names.
 */
internal class AgentPageModel(private val session: AgentSession, private val agentId: String) : ViewModel() {
    @androidx.compose.runtime.Immutable
    data class Read(val detail: AgentDetail? = null, val reading: Boolean = true, val error: Problem? = null)

    private val api = ConversationApi(bytesRequest = null, request = session.conversationRequest(), cloud = session.client.cloud)
    private val readState = MutableStateFlow(Read())
    val read: StateFlow<Read> = readState.asStateFlow()
    private val sharedFeed = SharedFeed(api, agentId) { readState.value.detail?.agent?.parentAgentId }
    private val sharedState = MutableStateFlow(SharedFeed.State())
    val shared: StateFlow<SharedFeed.State> = sharedState.asStateFlow()
    private val catalogState = MutableStateFlow<ModeCatalog?>(null)
    val catalog: StateFlow<ModeCatalog?> = catalogState.asStateFlow()
    private var wanted = 0 to 0
    private var asking: Job? = null
    private var observing = false

    suspend fun observe(): Unit = kotlinx.coroutines.coroutineScope {
        observing = true
        val pokes = Channel<Unit>(Channel.CONFLATED)
        launch { session.events.signalsFor(agentId).collect { pokes.trySend(Unit) } }
        launch {
            readDetail()
            for (poke in pokes) {
                delay(FIRST_DELAY_MS)
                readDetail()
                delay(EVERY_MS - FIRST_DELAY_MS)
            }
        }
        if (catalogState.value == null) launch {
            catalogState.value = try {
                api.catalog()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // The tiles keep the model's ID.
                null
            }
        }
        if (wanted != (0 to 0)) want(wanted.first, wanted.second)
        try { kotlinx.coroutines.awaitCancellation() } finally {
            observing = false
            asking?.cancel()
            pokes.close()
        }
    }

    private suspend fun readDetail() {
        readState.value = try {
            Read(api.agentDetail(agentId), reading = false)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // What was read stays; the page says why only while it has nothing.
            readState.value.copy(reading = false, error = Conversation.describe(e))
        }
    }

    /** History back far enough for [media] media and [links] links; asked while reading, it asks again once that is in. */
    fun want(media: Int, links: Int) {
        wanted = maxOf(wanted.first, media) to maxOf(wanted.second, links)
        if (!observing || asking?.isActive == true) return
        asking = viewModelScope.launch {
            do {
                val target = wanted
                sharedState.value = sharedFeed.load(target.first, target.second)
            } while (wanted != target && sharedState.value.hasMore && !sharedState.value.failed)
        }
    }

    private companion object {
        const val FIRST_DELAY_MS = 400L
        const val EVERY_MS = 2_000L
    }
}

/**
 * The agent page of [route]'s agent: what its chat under this page already
 * holds (its rows, mode and catalog, at once, as iOS's warm chat), home's
 * row and tree for its name, mark and family, the catalog's projects and
 * workspaces, and [AgentPageModel]'s reads.
 */
@Composable
internal fun AgentPageEntry(graph: AppGraph, nav: NavHostController, route: ConversationDetailsRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    if (session == null) {
        AgentPageScreen(
            AgentPageState(route.agentId, reading = false, error = stringResource(R.string.conversation_unavailable)),
            AgentPageActions(onBack = { nav.popBackStack() }),
        )
        return
    }
    val model = viewModel(key = "agentPage") { AgentPageModel(session, route.agentId) }
    com.slopus.happy.ui.components.StartedEffect(model) { model.observe() }
    val held = remember(nav, route.connectionId, route.agentId) { nav.heldConversation(route.connectionId, route.agentId) }
    val warm = held?.state?.collectAsStateWithLifecycle()?.value
    val read by model.read.collectAsStateWithLifecycle()
    val history by model.shared.collectAsStateWithLifecycle()
    val readCatalog by model.catalog.collectAsStateWithLifecycle()
    val feed by session.feed.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    val people by session.team.users.collectAsStateWithLifecycle()
    // What the chat in hand shows, read off the main thread as it changes.
    val rows = warm?.rows
    val inHand by produceState(Shared(), rows) { value = withContext(Dispatchers.Default) { Shared.of(rows.orEmpty()) } }

    val agent = read.detail?.agent ?: warm?.agent
    val row = remember(feed, route.agentId) { feed.conversations.firstOrNull { it.agentId == route.agentId } }
    val family = remember(feed, route.agentId) { AgentFamily.of(route.agentId, feed.rows) }
    val mode = read.detail?.mode ?: warm?.mode
    val choice = mode?.let { (warm?.catalog ?: readCatalog)?.model(it.providerId, it.modelId) }
    val workspace = agent?.workspaceId?.let(catalog.workspaces::get)
    val projectId = workspace?.string("projectId") ?: agent?.workspaceId?.takeIf { it in catalog.projects }
    // The bot this is the conversation of, the person's own one with a personal bot included.
    val bot = remember(catalog, route.agentId) { catalog.bots.values.firstOrNull { (it["agent"] as? kotlinx.serialization.json.JsonObject)?.string("id") == route.agentId } }
    val editableBot = bot?.takeIf { botEditable(it) || com.slopus.happy.agent.botCanEdit(it) }?.string("id")
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    val receiptBoard = remember(session, route.agentId) { agentReceipts(session, route.agentId) }
    if (features.readReceipts) LaunchedEffect(receiptBoard) { receiptBoard.askPolicy() }
    val receiptPolicy by receiptBoard.policy.collectAsStateWithLifecycle()
    val receiptScope = rememberCoroutineScope()
    // A private task: its card is its owner's, not one's a document was shared with.
    LaunchedEffect(session, route.agentId, catalog.sidebarOnly) { session.meetOwner(route.agentId) }
    val task = remember(catalog, route.agentId) { catalog.taskOf(route.agentId) }
    val privateTaskId = task?.takeIf { catalog.isPrivate(it) && it.string("ownerUserId").let { owner -> owner == null || catalog.userId == null || owner == catalog.userId } }?.string("id")
    // A private document is shared with people alone: its bar offers no link.
    val linked = remember(catalog, route.agentId) { catalog.privateDocument(route.agentId) == null }
    // An automation's conversation, which home lists no row for: named and pictured by the automation itself.
    val shares by session.shares.state.collectAsStateWithLifecycle()
    val automaton = shares.automatonOf(route.agentId)
    val botId = bot?.string("id")
    val taskId = task?.takeUnless { catalog.isDraft(route.agentId) }?.string("id")
    val avatars by session.entityAvatarsAvailable.collectAsStateWithLifecycle()
    val pictures by session.entityPicturesAvailable.collectAsStateWithLifecycle()
    val builtIn by session.entityIconsAvailable.collectAsStateWithLifecycle()
    val everywhere by session.entityAvatarsEverywhereAvailable.collectAsStateWithLifecycle()
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val botEdits = com.slopus.happy.ui.bots.rememberBotRowActions(session, pictures && builtIn)
    val taskEdits = com.slopus.happy.ui.connection.rememberTaskIconActions(session, avatars, builtIn, away = true)
    val edits = com.slopus.happy.ui.connection.rememberEntityAvatarEdits(session)
    val kind = if (row == null && task != null) AgentKind.Task else agentKind(row, agent?.subtask, agent?.parentAgentId)
    val state = AgentPageState(
        agentId = route.agentId,
        name = row?.title ?: automaton?.name?.ifBlank { null } ?: (bot ?: task)?.string("name")?.ifBlank { null } ?: agent?.title?.takeIf { it.isNotBlank() } ?: warm?.title,
        kind = kind,
        icon = automaton?.icon ?: bot?.let(EntityIcon::bot) ?: task?.let(EntityIcon::task),
        editable = when {
            bot != null -> com.slopus.happy.agent.botCanEdit(bot)
            taskId != null -> if (avatars) taskEdits.editable(taskId) else null
            automaton != null -> if (everywhere) com.slopus.happy.ui.automations.automatonEditable(automaton, permissions.canWrite) else null
            else -> null
        },
        working = agent?.isWorking == true,
        awaitingAnswer = agent?.pendingQuestionId != null,
        row = row,
        family = family,
        mode = mode,
        modelName = choice?.name,
        providerName = choice?.providerName,
        detail = read.detail,
        reading = read.reading,
        error = read.error?.let { problemText(it) },
        shared = inHand.merged(history.shared),
        sharedMore = history.hasMore,
        sharedReading = !history.read && inHand.isEmpty,
        project = projectId?.let(catalog.projects::get)?.string("name")?.takeIf { it.isNotBlank() },
        // A worktree of a project; a bot's or task's own folder is the bot or task.
        workspace = workspace?.takeIf { projectId != null && it.string("id") != projectId }?.string("name")?.takeIf { it.isNotBlank() },
        creator = agent?.creatorUserId?.let(people::get)?.name?.takeIf { it.isNotBlank() },
        parent = agent?.parentAgentId?.let { id -> AgentPageParent(id, feed.title(id) ?: catalog.agent(id)?.title?.takeIf { it.isNotBlank() }) },
        // A Cloud task has storage even when it has no computer or Git workspace.
        workspaceId = (agent?.workspaceId ?: row?.workspaceId)?.takeUnless { session.client.cloud },
        contextFiles = session.client.cloud && (kind == AgentKind.Task || kind == AgentKind.Subtask),
        lineChanges = row?.lineChanges,
        // The chat beneath picks it, once it knows its mode or the catalog's default, as its header did.
        chatMode = held?.let { warm?.mode ?: warm?.catalog?.defaults },
        botSettings = editableBot != null,
        receipts = receiptPolicy.takeIf { features.readReceipts },
        privateTask = privateTaskId?.let { PrivateTaskInfo(catalog.selfDestructAt(task)) },
    )
    val kept = rememberKeptMedia(graph, session, route.agentId)
    val connections by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val connection = connections.firstOrNull { it.id == route.connectionId }
    val failedChange = stringResource(R.string.private_task_change_failed)
    val failedDelete = stringResource(R.string.private_task_delete_failed)
    val context0 = LocalContext.current
    val edit by androidx.compose.runtime.rememberUpdatedState(newValue = fun() {
        val name = state.name.orEmpty()
        val wears: @Composable (androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp) -> Unit = { size, radius ->
            if (row != null) com.slopus.happy.ui.connection.ConversationMark(row.copy(icon = null), size, radius)
            else com.slopus.happy.ui.components.avatar.PlaceholderAvatar(route.agentId, size, shape = androidx.compose.foundation.shape.RoundedCornerShape(radius))
        }
        when {
            botId != null -> botEdits.edit(botId, name, state.icon, wears)
            taskId != null -> taskEdits.edit(taskId, name, wears = wears)
            automaton != null -> com.slopus.happy.ui.automations.editAutomaton(session, edits, automaton)
        }
    })
    val actions = remember(nav, model, session, route, kept, held, connection, kind, editableBot, privateTaskId, linked) {
        AgentPageActions(
            onBack = { nav.popBackStack() },
            onOpenConversation = { id -> if (id == route.agentId) nav.popBackStack() else nav.openConversation(route.connectionId, id) },
            onWant = model::want,
            onOpenChanges = { workspaceId -> nav.navigate(WorkspaceChangesRoute(route.connectionId, workspaceId)) },
            onOpenFiles = { id ->
                if (session.client.cloud) nav.navigate(com.slopus.happy.ui.files.ContextRoute(route.connectionId, id, com.slopus.happy.agent.ContextFiles.ROOT, directory = true))
                else nav.navigate(com.slopus.happy.ui.files.WorkspaceFilesRoute(route.connectionId, id))
            },
            loadMedia = { ref -> ConversationApi(session.conversationRequest()).media(route.agentId, ref) },
            loadMediaRange = { ref, range ->
                session.client.send(
                    "GET",
                    ConversationApi.mediaPath(route.agentId, ref),
                    headers = mapOf("Range" to "bytes=${range.first}-${range.last}"),
                    category = ref.category,
                )
            },
            kept = kept,
            onModeChange = { mode -> held?.setMode(mode) },
            link = if (linked) com.slopus.happy.ui.connection.shareLink(connection, HappyLink.Reference(HappyReferenceKind.Agent, route.agentId), kind?.shareRole()) else null,
            share = com.slopus.happy.ui.shares.Shareable(HappyLink.Reference(HappyReferenceKind.Agent, route.agentId), "", kind?.shareRole()),
            onEdit = { edit() },
            onOpenBotSettings = { editableBot?.let { nav.navigate(com.slopus.happy.ui.bots.BotSettingsRoute(route.connectionId, it)) } },
            // Put back where the server refuses: the switch shows what holds.
            onSelfDestruct = { timer ->
                val id = privateTaskId
                if (id != null) receiptScope.launch {
                    try {
                        session.setTaskSelfDestruct(id, timer.afterMs)
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        android.widget.Toast.makeText(context0, failedChange, android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
            },
            onDeleteTask = {
                val id = privateTaskId
                if (id != null) receiptScope.launch {
                    try {
                        session.deleteTask(id)
                        // Its chat closes as the task goes; this page goes with it.
                        nav.popBackStack()
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        android.widget.Toast.makeText(context0, failedDelete, android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
            },
            onReceiptsChange = { on ->
                receiptScope.launch {
                    try {
                        receiptBoard.setEnabled(on)
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (_: Exception) {
                    }
                }
            },
        )
    }
    // A link opens as one in the chat does: through this agent's workspace.
    val context = LocalContext.current
    val computer = computerName(graph, route.connectionId)
    // A Happy URL, or a share link carrying one, opens in the app.
    val happyLinks = com.slopus.happy.ui.connection.LocalHappyLinks.current
    val dark = com.slopus.happy.ui.theme.HappyTheme.colors.dark
    val links = remember(nav, computer, dark, route.agentId, happyLinks) {
        LinkOpener.agent(context, computer, dark, app = { url -> happyLinks?.open(url, route.connectionId) == true }) { url ->
            nav.openBrowser(route.connectionId, url, route.agentId)
        }
    }
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        ProvideLinks(links) { AgentPageScreen(state, actions) }
    }
}
