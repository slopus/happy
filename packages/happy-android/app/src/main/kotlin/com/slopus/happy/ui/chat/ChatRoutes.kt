package com.slopus.happy.ui.chat

import com.slopus.happy.connection.accountLinkState
import com.slopus.happy.connection.networkPath
import com.slopus.happy.net.ConnectionStatus
import com.slopus.happy.ui.page
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.R
import com.slopus.happy.model.ComposeKind
import com.slopus.happy.chat.ChatActions
import com.slopus.happy.chat.ChatFeed
import com.slopus.happy.chat.ChatMessage
import com.slopus.happy.chat.ChatSessionInfo
import com.slopus.happy.chat.ChatState
import com.slopus.happy.chat.ComposerModeResolver
import com.slopus.happy.chat.withSessionAccounts
import com.slopus.happy.chat.NoLivePresence
import com.slopus.happy.chat.PendingAgentCommunication
import com.slopus.happy.chat.StoreChatMessagesSource
import com.slopus.happy.chat.StoreChatSessionSource
import com.slopus.happy.chat.SyncChatActions
import com.slopus.happy.chat.SyncChatMessagesSource
import com.slopus.happy.chat.SyncChatPresenceSource
import com.slopus.happy.model.Machine
import com.slopus.happy.model.SessionState
import com.slopus.happy.model.gitStatusKey
import com.slopus.happy.model.isCliOutdated
import com.slopus.happy.model.resumeCommandBlock
import com.slopus.happy.projects.GitStatusServices
import com.slopus.happy.resume.ChatResumeOps
import com.slopus.happy.resume.ResumeOutcome
import com.slopus.happy.resume.SessionResumer
import com.slopus.happy.resume.rememberResumeTexts
import com.slopus.happy.sync.AgentModeField
import com.slopus.happy.sync.ComposerMirror
import com.slopus.happy.sync.DEFAULT_AGENT_ACCOUNT
import com.slopus.happy.sync.SpawnSessionResult
import com.slopus.happy.ui.attachments.LocalComposerImages
import com.slopus.happy.ui.attachments.LocalSessionAttachments
import com.slopus.happy.ui.attachments.attachmentNoticeAlert
import com.slopus.happy.ui.attachments.canUseAttachments
import com.slopus.happy.ui.attachments.prepareComposerAttachments
import com.slopus.happy.ui.attachments.rememberComposerImages
import com.slopus.happy.ui.attachments.rememberSessionAttachments
import com.slopus.happy.ui.autocomplete.LocalSuggestionSource
import com.slopus.happy.ui.autocomplete.rememberSessionSuggestions
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.session.rememberPendingChatRoute
import com.slopus.happy.ui.session.rememberSessionScreenSlots
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.files.MessageDetailRoute
import com.slopus.happy.ui.files.toolPressRoute
import com.slopus.happy.ui.home.SessionViewingEffect
import com.slopus.happy.ui.home.resumeAvailability
import com.slopus.happy.ui.usage.LocalUsageDisplay
import com.slopus.happy.ui.usage.UsageDisplay
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/** `/session/{id}`: one chat, or an empty one compose opened (a `compose-chat:` id, [ComposeChat]). */
@Serializable
data class SessionRoute(val id: String)

/**
 * A chat page keeps the chat it shows in place of its route's under this key: another tab of the
 * checkout, a resume's new session. The page stays, so the header, tab strip and composer do too.
 */
const val SHOWN_CHAT = "chat.shown"

/** The chat a `/session/{id}` page shows: [SHOWN_CHAT] once it has switched in place, else its route's. */
fun NavBackStackEntry.shownSessionId(): String = savedStateHandle.get<String>(SHOWN_CHAT) ?: toRoute<SessionRoute>().id

/**
 * The chat's destinations. [actions] go to the signed-in account (its
 * sender, composer and session RPCs). [onInfo] opens `/session/{id}/info`.
 */
fun NavGraphBuilder.chatRoutes(
    graph: AppGraph,
    nav: NavHostController,
    actions: ChatActions = SyncChatActions { graph.account.value },
    onInfo: (sessionId: String) -> Unit = {},
) {
    page<SessionRoute> { entry ->
        val route = entry.toRoute<SessionRoute>()
        val shown by remember(entry) { entry.savedStateHandle.getStateFlow<String?>(SHOWN_CHAT, null) }.collectAsState()
        // Each takes the chat the screen shows, which a compose chat's route id is not once it has started.
        ChatRoute(
            graph, shown ?: route.id, actions,
            onBack = { nav.popBackStack() },
            onInfo = onInfo,
            // An empty chat in this one's place, so Back still leads home.
            onCompose = { nav.composeChat(inPlace = true) },
            onToolPress = { sessionId, message -> nav.navigate(toolPressRoute(sessionId, message)) },
            onToolFilePress = { sessionId, message, file -> nav.navigate(MessageDetailRoute(sessionId, message.id, file = file)) },
            // A resume that comes back as another session, or another tab of the checkout, replaces this chat in place:
            // no push, and the page's header, tab strip and composer stay where they are.
            onOpenSession = { current, id -> if (id != current) entry.savedStateHandle[SHOWN_CHAT] = id },
            onComposeStarted = { id -> entry.savedStateHandle[COMPOSE_STARTED] = id },
        )
    }
}

@Composable
private fun ChatRoute(
    graph: AppGraph,
    routeId: String,
    actions: ChatActions,
    onBack: () -> Unit,
    onInfo: (sessionId: String) -> Unit,
    onCompose: () -> Unit,
    onToolPress: (sessionId: String, ChatMessage.ToolCallMessage) -> Unit,
    onToolFilePress: (sessionId: String, ChatMessage.ToolCallMessage, String) -> Unit,
    onOpenSession: (shown: String, sessionId: String) -> Unit,
    /** A compose chat's first send started this session. */
    onComposeStarted: (sessionId: String) -> Unit = {},
) {
    // A chat opened from a tab strip's `+` stands on its stand-in's id until the machine names it (Home's pending chats);
    // one compose opened, on its own id until its first send has started the session.
    val route = rememberPendingChatRoute(graph, routeId)
    val compose = rememberComposeChat(graph, routeId)
    compose?.startedId?.let { started -> LaunchedEffect(started) { onComposeStarted(started) } }
    val sessionId = compose?.sessionId ?: route.sessionId
    val account by graph.account.collectAsStateWithLifecycle()
    val feed = remember(account) {
        val sync = account
        ChatFeed(
            messages = sync?.let { SyncChatMessagesSource(it.messages, it.sender) } ?: StoreChatMessagesSource(graph.store),
            sessions = StoreChatSessionSource(graph.store),
            presence = sync?.let { SyncChatPresenceSource(it.presence) } ?: NoLivePresence,
        )
    }
    val state = rememberShownChatState(feed, sessionId)
    // A chat being started from a tab strip's `+` runs as the chat it was opened beside: that chat's
    // record and picks stand for it, from its first frame, until its own record is in.
    val anchorId = route.pending?.anchorSessionId
    val anchor = rememberAnchor(graph, anchorId, state)
    val anchorMirrorFlow = remember(account, anchorId) { anchorId?.let { account?.composer?.mirror(it) } }
    val anchorMirror by remember(anchorMirrorFlow) { anchorMirrorFlow ?: flowOf(null) }
        .collectAsStateWithLifecycle(anchorId?.let { account?.composer?.mirrors?.value?.get(it) })
    val settings by graph.settings.settings.collectAsStateWithLifecycle()
    // No session yet: the composer is the new-session draft's.
    val drafting = compose?.composing == true
    // The empty chat stands until the session its send started has loaded, so nothing flashes between.
    // Its row is waited for 15 s at most; once seen, or the wait over, an absent one is deleted (iOS 7d4ed9797).
    var awaitingRecord by rememberSaveable(compose?.routeId) { mutableStateOf(true) }
    val recordSeen = state.session != null
    LaunchedEffect(compose?.startedId, recordSeen) {
        if (compose?.startedId == null || !awaitingRecord) return@LaunchedEffect
        if (!recordSeen) delay(ComposeChat.RECORD_WAIT_MILLIS)
        awaitingRecord = false
    }
    val composing = compose != null && (drafting || (state.session == null && awaitingRecord))
    // One flow per account and chat: a new one would start a new draft.
    val mirrorFlow = remember(account, sessionId, drafting) { if (drafting) compose?.mirror else account?.composer?.mirror(sessionId) }
    val mirror by remember(mirrorFlow, drafting) { mirrorFlow.takeUnless { drafting } ?: flowOf(ComposerMirror()) }.collectAsStateWithLifecycle(ComposerMirror())
    // Each chat's own draft from its first frame, so a tab switched to never shows the last one's or a blank.
    val seed = route.pending?.takeIf { it.sessionId == null }?.draft ?: account?.composer?.mirrors?.value?.get(sessionId)?.draft
    val draft = key(routeId) {
        rememberComposerDraft(mirrorFlow, initial = seed.orEmpty(), onWrite = { text ->
            when {
                compose?.composing == true -> compose.writeDraft(text)
                !route.writeDraft(text) -> actions.setDraft(sessionId, text)
            }
        })
    }
    route.SeedDraft(draft)
    val resources = LocalResources.current
    val metadata = state.session?.metadata
    // No session yet: the chips are the new-session draft's, which the start sends.
    val draftOptions by remember(compose) { compose?.newSession?.options ?: flowOf(null) }.collectAsStateWithLifecycle(null)
    // A chat being started shows the picks it will start with (newSessionLikeSession): its anchor's.
    val modesMetadata = metadata ?: anchor?.metadata
    val modesMirror = if (metadata == null && anchor != null) anchorMirror ?: mirror else mirror
    val modes = remember(drafting, draftOptions, modesMetadata, modesMirror, settings.agentDefaultOverrides) {
        if (drafting) composeChatModes(draftOptions) else ComposerModeResolver.resolve(modesMetadata, modesMirror, settings.agentDefaultOverrides, resources::getString)
    }
    val latestMirror by rememberUpdatedState(mirror)
    val local by graph.localSettings.values.collectAsStateWithLifecycle()

    // sync.ts onSessionVisible's git half: the checkout is asked for its status now.
    val git = remember(graph) { GitStatusServices.of(graph) }
    LaunchedEffect(git, sessionId, account, drafting) { if (account != null && !drafting) git.sessionVisible(sessionId) }
    // useSessionVisibility: the open chat reads at once and can't turn unread.
    if (!drafting) SessionViewingEffect(graph, sessionId)
    val statuses by git.statuses.collectAsStateWithLifecycle()
    val gitStatus = gitStatusKey(metadata?.machineId, metadata?.path)?.let(statuses::get)

    // SessionView.tsx `shouldShowCliWarning`: an outdated CLI not yet acknowledged on this machine.
    val cliVersion = metadata?.version
    val machineId = metadata?.machineId
    val showCliWarning = isCliOutdated(cliVersion) && !(machineId != null && local.acknowledgedCliVersions[machineId] == cliVersion)
    val machine by rememberMachine(graph, machineId)
    // The computer's logins for the session's harness, open between turns.
    val shownModes = if (drafting) modes else modes.withSessionAccounts(metadata, machine?.metadata, state.sessionState)
    var switchingAccount by remember { mutableStateOf(false) }
    var resuming by remember { mutableStateOf(false) }
    val resumer = remember(graph) { SessionResumer.of(graph) }
    val resumeTexts = rememberResumeTexts()
    val scope = rememberCoroutineScope()
    var sending by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val notSent = stringResource(R.string.errors_unknown_error)
    val latestState by rememberUpdatedState(state)
    val latestSettings by rememberUpdatedState(settings)
    // An empty chat takes images for its first message when the harness it starts does (happy-ios 20e20e0a8).
    val composeOptions = compose?.newSession?.options?.collectAsStateWithLifecycle()?.value
    // Pictures are the tab's they were picked in: another tab starts without them.
    val images = key(routeId) {
        rememberComposerImages(
            enabled = when {
                drafting -> composeOptions?.let { canUseAttachments(starting = it.startAgent) } ?: true
                composing -> true
                else -> canUseAttachments(state.session?.metadata)
            },
        )
    }
    val latestImages by rememberUpdatedState(images)
    val notices = remember { mutableStateListOf<Alert>() }
    // Not lifecycle-bound: the change to the background is the one that matters.
    val foreground by graph.isForeground.collectAsState()

    fun report(e: Exception) {
        failure = e.message?.takeIf { it.isNotBlank() } ?: notSent
    }

    val latestCompose by rememberUpdatedState(onCompose)
    val screenActions = remember(sessionId, actions, feed, draft, resources, route, compose) {
        ChatScreenActions(
            onBack = onBack,
            onInfo = { onInfo(sessionId) },
            // An empty chat already here stays.
            onCompose = { if (compose?.composing != true) latestCompose() },
            onToolPress = { message -> onToolPress(sessionId, message) },
            onToolFilePress = { message, file -> onToolFilePress(sessionId, message, file) },
            onDraftChange = draft::set,
            onSend = onSend@{ text ->
                if (compose != null && compose.composing) {
                    return@onSend compose.send(text, latestImages) { started, rest -> actions.setDraft(started, rest) }
                }
                if (route.submit(text)) return@onSend draft.set("")
                val picked = latestImages?.images?.toList().orEmpty()
                if ((text.isBlank() && picked.isEmpty()) || sending) return@onSend
                // Questions the agent is blocked on are dismissed once the
                // message is delivered: it stands as the user's answer.
                val questions = latestState.pendingCommunications
                sending = true
                scope.launch {
                    try {
                        val plan = prepareComposerAttachments(graph, sessionId, latestState.session?.metadata, text, latestImages)
                        plan.notices.forEach { notices += attachmentNoticeAlert(it, resources) }
                        if (!plan.send || (text.isBlank() && plan.records.isEmpty())) return@launch
                        actions.send(sessionId, text, attachments = plan.records, awaitDelivery = questions.isNotEmpty())
                        picked.forEach { latestImages?.remove(it.id) }
                        // The composer empties once the text is accepted, unless it was edited meanwhile.
                        if (draft.text == text) draft.set("")
                        for (question in questions) {
                            val kind = (question as? PendingAgentCommunication.Unsupported)?.rawKind ?: "form"
                            runCatching { actions.cancelQuestion(sessionId, question.id, kind) }
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        report(e)
                    } finally {
                        sending = false
                    }
                }
            },
            // AgentInput.tsx: a failed stop shakes the button rather than raising an alert.
            onAbort = { actions.abort(sessionId) },
            loadOlder = { account?.messages?.loadOlder(sessionId) ?: false },
            onPermission = { answer, mode ->
                actions.answerPermission(sessionId, answer)
                if (mode != null) actions.setModes(sessionId, mapOf(AgentModeField.PERMISSION_MODE to mode))
            },
            onRetry = { localId -> scope.launch { runCatching { actions.retry(sessionId, localId) } } },
            onDiscard = { localId -> scope.launch { runCatching { actions.discard(sessionId, localId) } } },
            onSendFailureShown = { row -> row.failedLocalId?.let { AnalyticsReasons.sendFailureSeen(it, row.failure) } },
            onAnswerQuestion = { id, answers, kind -> actions.answerQuestion(sessionId, id, answers, kind) },
            onCancelQuestion = { id, kind -> actions.cancelQuestion(sessionId, id, kind) },
            onDismissCliWarning = {
                val machine = latestState.session?.metadata?.machineId
                val version = latestState.session?.metadata?.version
                if (machine != null && version != null) {
                    graph.localSettings.change { it.copy(acknowledgedCliVersions = it.acknowledgedCliVersions + (machine to version)) }
                }
            },
            onResume = onResume@{
                val session = latestState.session ?: return@onResume
                val machine = session.metadata?.machineId ?: return@onResume
                if (resuming) return@onResume
                resuming = true
                scope.launch {
                    try {
                        val ops = ChatResumeOps(actions, { latestMirror }, { latestSettings.agentDefaultOverrides })
                        when (val outcome = resumer.resume(ops, sessionId, machine, session.metadata, resumeTexts)) {
                            is ResumeOutcome.Resumed -> onOpenSession(sessionId, outcome.sessionId)
                            is ResumeOutcome.Failed -> failure = outcome.message
                            ResumeOutcome.InFlight -> Unit
                        }
                    } finally {
                        resuming = false
                    }
                }
            },
            // Only a new session's login can be picked; a running one's chip doesn't open.
            onAccountChange = onAccountChange@{ option ->
                if (compose != null && compose.composing) return@onAccountChange compose.selectAccount(option)
                val sessionMetadata = latestState.session?.metadata ?: return@onAccountChange
                val machineId = sessionMetadata.machineId ?: return@onAccountChange
                if (switchingAccount || option.key == (sessionMetadata.agentAccountId ?: DEFAULT_AGENT_ACCOUNT)) return@onAccountChange
                switchingAccount = true
                scope.launch {
                    try {
                        when (val result = actions.switchAccount(sessionId, machineId, option.key)) {
                            is SpawnSessionResult.Error -> failure = result.errorMessage
                            else -> actions.refreshSessions()
                        }
                    } finally {
                        switchingAccount = false
                    }
                }
            },
            onModeChange = onModeChange@{ field, option ->
                if (compose != null && compose.composing) return@onModeChange compose.selectMode(field, option)
                val patch = ComposerModeResolver.patch(field, option, latestState.session?.metadata, latestMirror)
                scope.launch {
                    try {
                        actions.setModes(sessionId, patch)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        report(e)
                    }
                }
            },
        )
    }

    CompositionLocalProvider(
        LocalSessionAttachments provides rememberSessionAttachments(graph, sessionId),
        LocalComposerImages provides images,
        LocalSuggestionSource provides rememberSessionSuggestions(graph, sessionId, state.session?.metadata),
        LocalUsageDisplay provides UsageDisplay(settings.alwaysShowContextSize, settings.usageLimitShowRemaining),
    ) {
        // The account's link, as home reads it: its socket, its catch-up and the network (iOS's LegacyLink).
        val socket by graph.connectionStatus.collectAsStateWithLifecycle()
        val catchingUp by graph.isSyncing.collectAsStateWithLifecycle()
        val context = androidx.compose.ui.platform.LocalContext.current
        val network by remember(context) { context.networkPath() }.collectAsStateWithLifecycle(initialValue = true)
        val link = rememberShownLinkState(accountLinkState(socket == ConnectionStatus.CONNECTED, catchingUp, network))
        // A compose chat that has started is its session's chat: the checkout's tabs are that session's.
        val slots = rememberSessionScreenSlots(graph, if (compose != null) sessionId else routeId, route.pending, anchor, state, onSwitch = { onOpenSession(sessionId, it) }, onBack = onBack)
        val chatSlots = if (compose != null && composing) {
            val kind by compose.newSession.kind.collectAsStateWithLifecycle()
            ChatScreenSlots(
                headerSubtitle = compose.progress(),
                pending = ChatPendingSlot(
                    compose.session,
                    focusComposer = true,
                    composerPlaceholder = if (kind == ComposeKind.Task) stringResource(R.string.compose_task_placeholder) else null,
                    headerShown = !compose.composing || compose.starting,
                ) { ComposeTarget(compose) },
            )
        } else {
            slots.chat
        }
        ChatScreen(
            state = state,
            link = link,
            draft = draft.text,
            bubbleColor = settings.userMessageBubbleColor,
            actions = screenActions,
            compactToolCalls = settings.compactToolCalls,
            groupToolCalls = settings.groupToolCalls,
            foreground = foreground,
            showLineNumbersInToolViews = settings.showLineNumbersInToolViews,
            modes = shownModes,
            gitStatus = gitStatus,
            showCliWarning = showCliWarning,
            slots = chatSlots,
            goalBar = slots.goalBar,
            activityBar = slots.activityBar,
            inactiveHint = state.session?.let { session ->
                // happy-app: a disconnected Happy CLI session; a Happy Agent session has its own lifecycle.
                if (state.sessionState != SessionState.Disconnected || session.isRig) return@let null
                InactiveHint(resumeAvailability(session.session, machine).canResume, resuming, session.metadata.resumeCommandBlock())
            },
        )
    }
    compose?.Dialogs()
    notices.firstOrNull()?.let { HappyAlert(it, onDismiss = { notices.removeAt(0) }) }
    failure?.let { message ->
        HappyAlert(
            Alert(stringResource(R.string.common_error), message, listOf(AlertButton(stringResource(R.string.common_ok)))),
            onDismiss = { failure = null },
        )
    }
}

/**
 * The chat's state. Switched in place to another chat, the screen keeps the one it leaves until the
 * new one has something to stand: its rows, its empty or deleted state, or [SWITCH_HOLD_MILLIS] gone
 * by. So a tab never blanks to the loading spinner while the store reads it.
 */
@Composable
private fun rememberShownChatState(feed: ChatFeed, sessionId: String): ChatState {
    val next by remember(feed, sessionId) { feed.state(sessionId) }.collectAsStateWithLifecycle<ChatState?>(null)
    var waited by remember(sessionId) { mutableStateOf(false) }
    LaunchedEffect(sessionId) {
        delay(SWITCH_HOLD_MILLIS)
        waited = true
    }
    val shown = remember { arrayOfNulls<ChatState>(1) }
    val current = next
    if (current != null && (waited || current.stands())) {
        SideEffect { shown[0] = current }
        return current
    }
    return shown[0] ?: current ?: ChatState()
}

/**
 * The chat [anchorId] names, read from the store; the one that was on screen at once when it is that
 * chat (`+` was pressed in it), so a new tab's composer and placeholder never wait on the read.
 */
@Composable
private fun rememberAnchor(graph: AppGraph, anchorId: String?, state: ChatState): ChatSessionInfo? {
    val seen = remember { arrayOfNulls<ChatSessionInfo>(1) }
    state.session?.let { session -> SideEffect { seen[0] = session } }
    val anchor = remember(anchorId) { mutableStateOf((state.session ?: seen[0])?.takeIf { it.id == anchorId }) }
    LaunchedEffect(anchorId) {
        if (anchorId == null) return@LaunchedEffect
        withContext(Dispatchers.IO) { graph.store.session(anchorId)?.let(ChatSessionInfo::from) }?.let { anchor.value = it }
    }
    return anchor.value
}

/** Whether [ChatScreen] has more than its spinner to show for this state. */
private fun ChatState.stands(): Boolean = sessionLoaded && (session == null || snapshot.loaded || snapshot.rows.isNotEmpty())

/** How long a chat switched to may leave the last one on screen before its spinner shows. */
private const val SWITCH_HOLD_MILLIS = 300L

/** The session's machine as the store has it now, re-read when machines change (off the main thread). */
@Composable
private fun rememberMachine(graph: AppGraph, machineId: String?): State<Machine?> {
    val versions by graph.store.versions.collectAsStateWithLifecycle()
    return produceState<Machine?>(null, machineId, versions.machines, versions.machineActivity) {
        value = machineId?.let { id -> withContext(Dispatchers.IO) { graph.store.machine(id)?.let(Machine::from) } }
    }
}
