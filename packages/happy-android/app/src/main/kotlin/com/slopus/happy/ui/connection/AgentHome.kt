package com.slopus.happy.ui.connection

import com.slopus.happy.ui.conversation.shareRole
import com.slopus.happy.ui.home.HomeAnnouncementArea

import com.slopus.happy.ui.content.title
import com.slopus.happy.ui.conversation.refusalText
import androidx.compose.ui.platform.LocalResources
import com.slopus.happy.ui.call.voiceTouch
import com.slopus.happy.ui.call.rememberVoiceTouchSource
import com.slopus.happy.call.CallControl
import androidx.compose.material3.FloatingActionButtonDefaults
import com.slopus.happy.BuildConfig
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.DisposableEffect
import com.slopus.happy.ui.call.rememberMicrophonePermission
import com.slopus.happy.ui.call.CallFixtures
import com.slopus.happy.ui.call.activity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.slopus.happy.ui.call.VoiceGlyph
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.height
import androidx.compose.ui.graphics.graphicsLayer
import com.slopus.happy.ui.tablet.LocalSidebarHome
import com.slopus.happy.ui.tablet.SidebarFootBar
import com.slopus.happy.ui.tablet.SidebarSearchField
import com.slopus.happy.ui.tablet.SidebarSpec
import com.slopus.happy.ui.rememberHomeAccountSwitch
import com.slopus.happy.ui.components.PageBackHandler as BackHandler
import androidx.activity.compose.ReportDrawnWhen
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.contentColorFor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import com.slopus.happy.search.SearchAnswer
import com.slopus.happy.search.SearchClient
import com.slopus.happy.search.SearchHit
import com.slopus.happy.search.SearchScope
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.RememberObserver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.AppGraph
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import androidx.compose.ui.text.style.TextOverflow
import androidx.navigation.NavDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavDestination.Companion.hasRoute
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.R
import com.slopus.happy.artifacts.ArtifactRef
import com.slopus.happy.artifacts.CollaborativeType
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.conversation.Typesetter
import com.slopus.happy.ui.conversation.ProsePalette
import com.slopus.happy.ui.conversation.ConversationRowActions
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.decode
import androidx.compose.ui.platform.LocalConfiguration
import com.slopus.happy.ui.chat.MessageLiftSpec
import androidx.compose.ui.platform.LocalDensity
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.chiefOfStaffName
import com.slopus.happy.agent.withoutEmptyBots
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.homePage
import com.slopus.happy.ui.tablet.DrawerButton
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.TaskDirectory
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.connection.LinkState
import com.slopus.happy.ui.chat.rememberShownLinkState
import com.slopus.happy.ui.conversation.linkState
import com.slopus.happy.ui.components.TopBar
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.GlassBarLayout
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.LocalBarOnGlass
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuButton
import com.slopus.happy.ui.home.rememberAccountMenu
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.DarkColors
import com.slopus.happy.ui.start.ComputerRoute
import com.slopus.happy.ui.start.ServersRoute
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.LightColors
import com.slopus.happy.ui.theme.RoleToken
import com.slopus.happy.ui.theme.themed
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import com.slopus.happy.agent.isArchived
import com.slopus.happy.agent.ChatSyncProgress
import com.slopus.happy.agent.string

/** Everything an agent connection's home asks of the app. */
@Immutable
class AgentHomeActions(
    /** Opens the conversation [agentId] of this connection. */
    val onOpenConversation: (agentId: String) -> Unit,
    /** Opens an empty new chat. */
    val onCompose: () -> Unit,
    val onSettings: () -> Unit,
    /** Opens a row of the connection's settings search found ([openAgentSettingsRow]). */
    val onSettingsRow: (AgentSettingsRow) -> Unit,
    val onSwitchAccount: (String) -> Unit,
    /** Scans a code and adds the Happy account or agent connection it is for. */
    val onAdd: () -> Unit,
    /** The account menu's Connect: Happy Cloud or Local Happy ([com.slopus.happy.ui.connection.LocalConnect]). */
    val onConnect: () -> Unit = onAdd,
    /** Opens the agent's artifacts, one Surface, and one artifact. */
    val onOpenArtifacts: () -> Unit = {},
    /** Opens the Spaces catalog, as a New Tab's Go to does. */
    val onOpenSpaces: () -> Unit = {},
    val onOpenSpace: (String, Boolean) -> Unit = { _, _ -> },
    val onOpenSurface: (AgentFeedRow.Surface) -> Unit = {},
    val onOpenArtifact: (ArtifactRef) -> Unit = {},
    /** Opens the person's Feed on this computer. */
    val onOpenFeed: () -> Unit = {},
    /**
     * Leaves or archives what a conversation row names ([AgentFeedRow.Conversation.archive],
     * [com.slopus.happy.agent.ArchiveTarget]): its row goes at once and comes
     * back if the computer refuses. Null offers neither.
     */
    val onArchive: (suspend (AgentFeedRow.Conversation) -> Unit)? = null,
    /**
     * Archives the worktree's workspace a folder row names
     * ([AgentFeedRow.Folder.archive], [com.slopus.happy.agent.AgentSession.archive]),
     * once the person confirms: its row and chats go at once and come back if
     * the computer refuses. Null offers no Archive workspace.
     */
    val onArchiveWorkspace: (suspend (AgentFeedRow.Folder) -> Unit)? = null,
    /** Signs a team server in again, once its sign-in expired (edge SSO). */
    val onSignIn: () -> Unit = {},
    /** Opens new work with "+"'s sheet up, for its first message's picture. */
    val onComposeWithPicture: () -> Unit = onCompose,
    val onOpenPlugins: () -> Unit = {},
    val onOpenPipelines: () -> Unit = {},
    val onOpenAutomations: () -> Unit = {},
    /** The Widgets page, on one widget or at its top. */
    val onOpenWidgets: (String?) -> Unit = {},
    /** The team's own pages: Handbook, Memory or Files ([AgentFeedRow.teamPage]). */
    val onOpenTeamPage: (AgentFeedRow) -> Unit = {},
    /** Starts a voice call on this connection ([com.slopus.happy.call.CallController]); null shows no voice button. */
    val onVoice: (() -> Unit)? = null,
    /** Opens a vault's folder ([folder]) or file that search found. */
    val onOpenVaultItem: (vaultId: String, itemId: String, folder: Boolean, name: String) -> Unit = { _, _, _, _ -> },
    /** The person's role starts work: compose, its picture and the voice call show; a viewer's home has none of them. */
    val canCompose: Boolean = true,
    /** The person's role writes to the Chief of Staff, so settings' asks of it are found by search. */
    val canAskChief: Boolean = true,
    /** Projects belong to self-hosted connections, never Cloud. */
    val projectsAvailable: Boolean = true,
    /** Settings' search finds Hide subtasks: the server keeps it (§11). */
    val hideSubtasksAvailable: Boolean = false,
    /** Settings' search finds Send read receipts: the server keeps receipts (§5). */
    val receiptsAvailable: Boolean = false,
    /** Settings' search finds Server: the person owns a server that keeps receipts. */
    val serverAvailable: Boolean = false,
    /** Settings has the row for what agents may always do in this app. */
    val clientToolsAvailable: Boolean = false,
    /** Settings has Location: the server keeps where people are. */
    val locationAvailable: Boolean = false,
    val notificationsAvailable: Boolean = false,
    /** The agent signs provider accounts in (health's `capabilities.providerSignIn`), so search finds Inference. */
    val providerAccountsAvailable: Boolean = false,
    val cloudSettingsAvailable: Boolean = false,
    /** `GET /v0/payments` answers ([com.slopus.happy.agent.AgentSession.billingAvailable]), so search finds Billing. */
    val billingAvailable: Boolean = false,
    /** Opens a team member's profile; null where there are none (any server but Happy Cloud's), and search finds no people. */
    val onOpenPerson: ((userId: String) -> Unit)? = null,
    /** What the Channels and Direct messages rows do; null on a server without Happy Messaging. */
    val messaging: com.slopus.happy.ui.messaging.MessagingRowActions? = null,
    /** Discards a draft task (archives it): its held row's Discard draft. */
    val onDiscardDraft: ((taskId: String) -> Unit)? = null,
    /** Bots' +: asks the Chief of Staff for a new bot; null where the person may not make bots there. */
    val onNewBot: (() -> Unit)? = null,
    /** A held row's items beyond Discard draft ([com.slopus.happy.ui.bots.BotRowActions]: a bot's name and picture; [TaskIconActions]: a task's name and icon). */
    val holdActions: (AgentFeedRow.Conversation) -> List<HoldAction> = { emptyList() },
    /** Opens a conversation or channel on one of its messages, lit (`searchV2` with `messageWindow`); null opens the conversation. */
    val onOpenMessage: ((place: com.slopus.happy.agent.HappyLink.MessagePlace, messageId: String) -> Unit)? = null,
    /** Opens the person's inbox (§12). */
    val onOpenInbox: () -> Unit = {},
) {
    /** The section titles' +, from what the person may do here. */
    val sectionAdds = HomeSectionAdds(onNewBot = onNewBot, onNewThread = onCompose.takeIf { canCompose }, messaging = messaging)
}

/** A Material icon button around one of the app's glyphs, at Material's 24. */
@Composable
internal fun BarIconButton(icon: Ionicon, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    IconButton(onClick = onClick, modifier = modifier, enabled = enabled) {
        Icon(icon, 24.dp, LocalContentColor.current, contentDescription = label)
    }
}

/** Sync all ([com.slopus.happy.agent.ChatSync]): while a pass runs, its glyph shrinks inside a ring of how far it is. */
@Composable
private fun SyncAllButton(progress: ChatSyncProgress, onClick: () -> Unit) {
    val color = LocalContentColor.current
    IconButton(onClick = onClick, modifier = Modifier.testTag(AgentHomeTags.SYNC_ALL)) {
        Box(contentAlignment = Alignment.Center) {
            if (progress.running) {
                if (progress.total > 0) {
                    val fraction = progress.done.toFloat() / progress.total
                    androidx.compose.material3.CircularProgressIndicator(progress = { fraction }, modifier = Modifier.size(28.dp), color = color, strokeWidth = 2.dp)
                } else {
                    androidx.compose.material3.CircularProgressIndicator(Modifier.size(28.dp), color = color, strokeWidth = 2.dp)
                }
            }
            Icon(Ionicon.SyncOutline, if (progress.running) 16.dp else 24.dp, color, contentDescription = stringResource(R.string.agent_home_sync_all))
        }
    }
}

/**
 * A [TopBar] whose [container] colour runs the whole width (under the
 * status bar too) while the bar itself is held to the content width and
 * centred, so on a wide window its controls line up with the rows beneath
 * rather than sitting out at the glass. A no-op on a phone, where the
 * content width is the window ([ContentWidth]). Inside a [GlassBarLayout]
 * the colour is the glass's. Over home's cards the bar comes [inset] further
 * in ([HomeCardSpec.inset]), so its outer glyphs stand on the rows' content
 * inside the cards, not on the cards' edges; the targets stay 48.
 */
@Composable
internal fun AgentTopBar(
    tag: String,
    container: Color,
    navigationIcon: @Composable () -> Unit,
    title: @Composable () -> Unit,
    actions: @Composable RowScope.() -> Unit = {},
    inset: Dp = 0.dp,
) {
    val layout = LocalWindowLayout.current
    // On glass the glass is the ground ([GlassBarLayout]).
    Box(Modifier.fillMaxWidth().then(if (LocalBarOnGlass.current) Modifier else Modifier.background(container))) {
        TopBar(
            modifier = Modifier.contentMaxWidth(layout).testTag(tag).padding(horizontal = inset),
            navigationIcon = navigationIcon,
            title = title,
            actions = actions,
        )
    }
}

/**
 * Home while an agent connection is open: a top bar ([AgentTopBar]) with the
 * account menu (the agent's own picture) as its navigation, the agent's
 * name as its title (the link's status in its place while on its way, [BarTitle]),
 * and settings as its action; on a phone with the drawer the drawer's ☰
 * comes first and settings is the drawer's. No composer. Then the
 * conversations ([AgentHomeList]), with new chat as a floating button at
 * the bottom end, or a state page while there are none to show. On a phone
 * search is a pill heading the list, or the state page ([HomeSearchRest]):
 * tapped, it travels up over the bar, pushing the bar's own controls off,
 * while the list goes up with it and the results fade in over it, standing
 * still ([HomeSearchOverlay], after Telegram), what it looks in heading
 * them ([SearchScopeRow]). Closing is the exact
 * reverse, and home keeps its scroll.
 */
@Composable
fun AgentHomeScreen(
    name: String,
    feed: AgentFeed,
    status: AgentLinkStatus,
    accounts: AccountMenu,
    actions: AgentHomeActions,
    /** A team server signed in to but without the person's profile yet: SignInRequired asks for a name instead. */
    profileRequired: Boolean = false,
    /** What the title shows of the link, debounced ([rememberShownLinkState]) by [AgentHome]; as [status] stands by default. */
    link: LinkState = status.linkState(syncing = false, network = true),
    /** The computer's refusal of something done here, for a few seconds ([com.slopus.happy.agent.AgentSession.notice]). */
    notice: String? = null,
    /** A held conversation row's preview card inside ([ChatPreviewTranscript]); null holds nothing (iOS bf177c134). */
    preview: (@Composable (AgentFeedRow.Conversation) -> Unit)? = null,
    /** Home's list; [AgentHome] keeps its place across the tablet's breakpoint and the sidebar's hiding ([rememberAgentHomeListState]). */
    listState: LazyListState = rememberLazyListState(),
    /** What search finds beyond home's rows, read while it is open ([AgentSearchSources.read]), with what [searchReads] read. */
    searchSources: suspend (read: Map<String, JsonObject>) -> AgentSearchSources = { AgentSearchSources.None },
    /** What search reads from the computer as it opens that the phone hasn't kept ([AgentSearchSources.reads]). */
    searchReads: suspend () -> Map<String, JsonObject> = { emptyMap() },
    /** Search's daemon half for a query in a scope ([AgentSession.search]); null, or answering null, searches the phone alone. */
    search: (suspend (String, SearchScope) -> SearchAnswer?)? = null,
    /** The team members read so far ([com.slopus.happy.agent.TeamDirectory]), whom search's People scope lists and whose pictures they wear. */
    people: Map<String, TeamUser> = emptyMap(),
    /** The new sidebar's layout (docs/sidebar-layout.md) where the server keeps one: home is drawn and arranged from it. */
    layout: HomeLayout? = null,
    taskDirectory: JsonObject? = null,
    searchGeneration: Long = 0,
    /** Where reading every chat stands ([com.slopus.happy.agent.ChatSync]), shown on [onSyncAll]'s button. */
    chatSync: ChatSyncProgress = ChatSyncProgress(),
    /** Sync all: every chat that changed is read now; null offers no button. */
    onSyncAll: (() -> Unit)? = null,
    /** Word of something going well (Sync all's progress), in the notice row's place when nothing is wrong. */
    info: String? = null,
) {
    val colors = HappyTheme.colors
    val reduceMotion = rememberReduceMotion()
    // As the tablet's sidebar, home wears its chrome (iOS f3ac778cb): search is a field at the top of the list,
    // settings and compose a bar at its foot, and the bar holds the account and its name alone.
    val sidebar = LocalSidebarHome.current
    // On a phone with the drawer (an agent connection's), Settings and home's places are the drawer's: home is its
    // bots, tasks and projects, and its bar starts with the drawer's ☰, then the account menu.
    val drawer = sidebar == null && LocalMainPanel.current?.drawer == true
    val canMakeBot = actions.sectionAdds.onNewBot != null
    val shownFeed = remember(feed, drawer, canMakeBot) {
        (if (drawer) feed.withoutPlaces() else feed).let { if (canMakeBot) it else it.withoutEmptyBots() }
    }
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    // What it looks in: everything, until the person narrows it, and again once it closes.
    var scope by rememberSaveable { mutableStateOf(SearchScope.Everything) }
    val focus = LocalFocusManager.current
    val coroutines = rememberCoroutineScope()
    // The workspace whose Archive waits on the confirm: archiving one removes its folder for good.
    var confirmingArchive by remember { mutableStateOf<AgentFeedRow.Folder?>(null) }
    val closeSearch = {
        focus.clearFocus()
        searching = false
        query = ""
        scope = SearchScope.Everything
    }
    BackHandler(enabled = searching, onBack = closeSearch)
    // A folder a link opened is shown where it stands in the list, so search gives way to it.
    val revealingFolder = layout?.state?.revealing
    LaunchedEffect(revealingFolder) { if (revealingFolder != null && searching) closeSearch() }
    // On a phone search is the list's first item, which travels into the header and back ([HomeSearchOverlay]).
    val phone = sidebar == null
    val travel = rememberHomeSearchTravel(searching, reduceMotion)
    val searchAway by remember(travel) { derivedStateOf { searching || travel.started } }

    val problem = noticeMessage(status, profileRequired, notice)
    // Something wrong goes first; otherwise the row may carry good news, in calmer colors.
    val bannerText = problem ?: info
    val bannerCalm = problem == null && info != null
    val atStart = listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset == 0
    LaunchedEffect(bannerText) {
        // Inserting the notice above a full list otherwise preserves its first
        // keyed row and puts the notice offscreen. Readers at the top see it;
        // readers further down keep their current anchor.
        if (atStart) listState.scrollToItem(0)
    }

    val ownItems = remember(shownFeed) { agentHomeItems(shownFeed) }
    // With the layout, the shown space's cards: home's own places (but those the drawer holds), its widgets, its recents.
    val items = if (layout != null) layout.items else ownItems
    // New work takes the screen, so the search gives it back first (iOS); everything else leaves it for coming back.
    val compose = {
        closeSearch()
        actions.onCompose()
    }
    val searchEntries = rememberSearchEntries(actions, closeSearch)
    val untitled = stringResource(R.string.session_new_chat)
    val artifacts = stringResource(R.string.artifacts_title)
    val feedTitle = stringResource(R.string.feed_title)
    val inboxTitle = stringResource(R.string.tabs_inbox)
    val plugins = stringResource(R.string.plugins_title)
    val pipelines = stringResource(R.string.pipelines_title)
    val automations = stringResource(R.string.automations_title)
    val widgetsTitle = stringResource(R.string.widgets_title)
    val handbookTitle = stringResource(R.string.handbook_title)
    val memoryTitle = stringResource(R.string.memory_title)
    val filesTitle = stringResource(R.string.vaults_files_title)
    val spacesTitle = stringResource(R.string.spaces_title)
    val words = rememberAgentSearchWords()
    // What the phone hasn't kept, read once as search opens; then the sources, again as home changes under it.
    val read by produceState(emptyMap<String, JsonObject>(), searching, searchGeneration) {
        value = if (searching) searchReads() else emptyMap()
    }
    val sources by produceState(AgentSearchSources.None, searching, feed, read, taskDirectory) {
        if (searching) {
            val directory = taskDirectory?.let { mapOf(TaskDirectory.RESOURCE to it) }.orEmpty()
            value = searchSources(read + directory)
        } else value = AgentSearchSources.None
    }
    // The daemon's half, asked a moment after the typing stops; a new query or scope cancels the one in flight. It is
    // kept with the scope it was asked for: until the next one comes, this is still the last one's.
    val remote by produceState<Pair<SearchScope, SearchAnswer>?>(null, searching, query, scope, search, searchGeneration) {
        val asked = query.trim()
        if (!searching || asked.isEmpty() || search == null) {
            value = null
            return@produceState
        }
        delay(SEARCH_DEBOUNCE_MS)
        value = try {
            search(asked, scope)?.let { scope to it }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline or refused: the phone's results alone.
            null
        }
    }
    // One without a name is found by what it is called meanwhile.
    val unnamed = com.slopus.happy.content.ContentKind.entries.associateWith { it.title(null) }
    val results = remember(feed, query, scope, searchEntries, sources, remote, people, unnamed) {
        val label = { row: AgentFeedRow ->
            when (row) {
                is AgentFeedRow.Conversation -> row.title ?: row.content?.let(unnamed::get) ?: untitled
                is AgentFeedRow.Folder -> row.name
                is AgentFeedRow.Surface -> row.name
                is AgentFeedRow.Vault -> row.name
                is AgentFeedRow.ServerProject -> row.name
                AgentFeedRow.Artifacts -> artifacts
                is AgentFeedRow.OpenSpace -> null
                AgentFeedRow.Plugins -> plugins
                AgentFeedRow.Pipelines -> pipelines
                AgentFeedRow.Automations -> automations
                AgentFeedRow.Widgets -> widgetsTitle
                AgentFeedRow.Handbook -> handbookTitle
                AgentFeedRow.Memory -> memoryTitle
                AgentFeedRow.Files -> filesTitle
                is AgentFeedRow.Widget -> row.widget.name
                is AgentFeedRow.Feed -> feedTitle
                is AgentFeedRow.Inbox -> inboxTitle
                is AgentFeedRow.Channel -> "#${row.name}"
                is AgentFeedRow.DirectMessage -> row.people.joinToString(", ") { it.name }.ifBlank { null }
                // Found as a Space or an automaton ([AgentSearchSources.spaces], [AgentSearchSources.automata]).
                is AgentFeedRow.Shared -> null
                // The new sidebar's alone: each half is found as its own row.
                is AgentFeedRow.Split -> null
                // The new sidebar's own entries; search finds them as artifacts, pages and conversations.
                is AgentFeedRow.Artifact, AgentFeedRow.SpacesCatalog, is AgentFeedRow.AgentEntry, is AgentFeedRow.Link -> null
                // Its items are found as their own rows.
                is AgentFeedRow.TabFolder -> null
                is AgentFeedRow.Section -> null
            }
        }
        // Only the answer to what is typed now, in this scope, joins in; an earlier one's would bring in what no longer answers.
        val answer = remote?.takeIf { it.first == scope }?.second?.takeIf { it.query == query.trim().take(SearchClient.MAX_QUERY) }?.let { found ->
            // A server's projects are found only while its `projects` flag is on; a Space, or the Spaces catalog, only where Spaces are.
            found.copy(hits = found.hits.filterNot { ((it is SearchHit.Space || (it as? SearchHit.Page)?.pageId == "spaces") && !feed.spaces) || (it is SearchHit.ServerProject && !feed.serverProjects) })
        }
        // The Spaces catalog has no home row, but a New Tab's Go to opens it, so search finds it too.
        val places = if (feed.spaces) listOf(AgentSearchEntry("spaces", spacesTitle, Ionicon.LayersOutline, actions.onOpenSpaces)) else emptyList()
        agentSearchResults(feed, query, label, words, searchEntries.first, searchEntries.second, sources, answer, people = actions.onOpenPerson != null, cloud = actions.cloudSettingsAvailable, places = places, scope = scope, team = people.values)
    }

    // One ground under the bar and the page, the chat's own (surface), light and dark; the cards sit on it, as on iOS.
    // The bar is glass over the page: the cards scroll on under it, softened.
    val ground = colors.surface
    val phase = when {
        // Nothing read yet: it loads while the link is on its way, which it always is unless something
        // other than the network keeps it away (a pairing to redo, an update, a sign-in), which says so.
        !feed.loaded && !status.needsAction -> HomePhase.Loading
        !feed.loaded -> HomePhase.Unavailable
        // The layout's strip is the way to everything, so it is never an empty page.
        layout != null -> HomePhase.List
        // Fixed places alone are no home yet: the first chat is. Channels and DMs are, though empty: their
        // titles carry the + that starts one.
        shownFeed.rows.all { (it is AgentFeedRow.Section && !it.section.actionable) || it.homePage } -> HomePhase.Empty
        else -> HomePhase.List
    }
    val chatPreview = remember { ChatPreview() }
    val discardDraft = stringResource(R.string.pins_discard_draft)
    // A draft's held menu ends with throwing it away (archiving it), as any other task's archive would.
    val draftActions = remember(actions, discardDraft) {
        { row: AgentFeedRow.Conversation ->
            val discard = actions.onDiscardDraft?.takeIf { actions.canCompose }
            val taskId = row.taskId
            if (discard == null || taskId == null || !row.draft || row.depth != 0) emptyList()
            else listOf(HoldAction(discardDraft, Ionicon.TrashOutline, destructive = true) { discard(taskId) })
        }
    }
    // Out of reach once search is on its way back.
    val scopeRow: @Composable (Modifier) -> Unit = { modifier -> SearchScopeRow(scope, { scope = it }, modifier, enabled = searching) }
    val scopeHeight = SearchScopeSpec.height()
    // [fieldFoot], what the search field over them takes; its sections are right under it.
    val searchResults: @Composable (fieldFoot: Dp) -> Unit = { fieldFoot ->
        // What a result opens leaves the search as it was, for coming back; only the keyboard goes.
        AgentSearchResults(
            query = query,
            results = results,
            onOpenConversation = { id ->
                focus.clearFocus()
                actions.onOpenConversation(id)
            },
            onOpenArtifacts = {
                focus.clearFocus()
                actions.onOpenArtifacts()
            },
            onOpenFeed = {
                focus.clearFocus()
                actions.onOpenFeed()
            },
            onOpenInbox = {
                focus.clearFocus()
                actions.onOpenInbox()
            },
            onOpenPlugins = {
                focus.clearFocus()
                actions.onOpenPlugins()
            },
            onOpenPipelines = {
                focus.clearFocus()
                actions.onOpenPipelines()
            },
            onOpenAutomations = {
                focus.clearFocus()
                actions.onOpenAutomations()
            },
            onOpenWidgets = { widgetId ->
                focus.clearFocus()
                actions.onOpenWidgets(widgetId)
            },
            onOpenSurface = { surface ->
                focus.clearFocus()
                actions.onOpenSurface(surface)
            },
            onOpenArtifact = { artifact ->
                focus.clearFocus()
                actions.onOpenArtifact(artifact)
            },
            onOpenHit = { hit -> openHit(hit, actions)?.let { open -> { focus.clearFocus(); open() } } },
            people = people,
            onOpenPerson = { userId ->
                focus.clearFocus()
                actions.onOpenPerson?.invoke(userId)
            },
            onPull = { focus.clearFocus() },
            onClose = closeSearch,
            selected = sidebar?.selected,
            bottomClearance = if (sidebar != null) SidebarSpec.listClearance() else 0.dp,
            topInset = fieldFoot + scopeHeight,
            scope = scope,
            onOpenChannel = { channelId ->
                focus.clearFocus()
                actions.messaging?.onOpen?.invoke(channelId)
            },
        )
    }
    // A row's swipe and its preview's menu archive alike, without waiting on the computer.
    val archive: ((AgentFeedRow.Conversation) -> Unit)? = remember(actions.onArchive, coroutines) {
        actions.onArchive?.let { run -> { row: AgentFeedRow.Conversation -> coroutines.launch { run(row) }; Unit } }
    }
    val archiveTitle = stringResource(R.string.session_archive_action)
    val leaveTitle = stringResource(R.string.task_leave)
    val previewBlur = with(LocalDensity.current) { MessageLiftSpec.blur.toPx() }
    Box(Modifier.fillMaxSize()) {
        GlassBarLayout(
            modifier = Modifier.fillMaxSize().chatPreviewBackdrop(chatPreview, previewBlur).background(ground),
            ground = ground,
            // Only the list runs under the bar, and the phone's search results. The other states, and the sidebar's
            // results, are held below its foot, with no feather over them.
            feathered = if (phone) phase == HomePhase.List || searchAway else phase == HomePhase.List && !searching,
            bar = {
                Box(if (phone) Modifier.searchPushesOff(travel, open = searching) else Modifier) {
                    AgentTopBar(
                        tag = AgentHomeTags.BAR,
                        container = ground,
                        navigationIcon = { AgentHomeLeading(drawer, accounts, actions.onSwitchAccount, actions.onConnect) },
                        title = { BarTitle(name, link, AgentHomeTags.TITLE, AgentHomeTags.STATUS) },
                        actions = {
                            if (phone) onSyncAll?.let { SyncAllButton(chatSync, it) }
                            if (phone && !drawer) BarIconButton(Ionicon.SettingsOutline, stringResource(R.string.settings_title), actions.onSettings, Modifier.testTag(AgentHomeTags.SETTINGS))
                        },
                        inset = HomeCardSpec.inset,
                    )
                }
            },
            over = if (phone && searchAway) {
                { foot ->
                    Box(Modifier.fillMaxSize()) {
                        // Over the bar's glass, which would soften them, and with the results as they come and go.
                        scopeRow(Modifier.padding(top = foot).searchResultsFade(travel))
                        HomeSearchOverlay(travel, foot, searching, query, { query = it }, { searching = true }, closeSearch)
                    }
                }
            } else {
                null
            },
        ) { barTop ->
            // The sidebar's page never moves; the phone's goes up with its search.
            val page = @Composable { HomeAnnouncementArea(barTop, enabled = phone || !searching) { top ->
            Box(modifier = Modifier.fillMaxSize()) {
                val barFoot = top - GlassSpec.feather
                // The sidebar's sections and results start at its search field's foot; the list fades from under them.
                val resultsTop = top + SidebarSpec.searchTop + SidebarSpec.searchHeight
                val listFaded = sidebar != null && searching
                val listAlpha by animateFloatAsState(if (listFaded) 0f else 1f, tween(AgentSearchSpec.FADE_MS, easing = EaseOut), label = "sidebarSearch")
                // Where there is no list to head, the phone's search stands where the list's would, over the state's own room.
                val pinnedSearch = @Composable { if (phone) HomeSearchRest(travel, searchAway, { searching = true }, Modifier.padding(top = top)) }
                val stateTop = if (phone) top + HomeSearchSpec.height() - HomeSearchSpec.stateOverlap else barFoot
                // The loader fades into what comes, and every state into the next.
                Crossfade(phase, label = "agentHome") { shown ->
                    when (shown) {
                        HomePhase.Loading -> {
                            LoadingIndicator(Modifier.padding(top = barFoot).testTag(AgentHomeTags.SPINNER))
                            pinnedSearch()
                        }
                        // Removed keeps a plain glyph, as desktop's errors do.
                        HomePhase.Unavailable -> {
                            StatePage(
                                tag = AgentHomeTags.UNAVAILABLE,
                                icon = Ionicon.AlertCircleOutline,
                                title = null,
                                body = statusMessage(status, profileRequired),
                                action = signInAction(status, actions, profileRequired),
                                modifier = Modifier.padding(top = stateTop),
                            )
                            pinnedSearch()
                        }
                        // Desktop's wand beside the button that makes the first chat.
                        HomePhase.Empty -> {
                            StatePage(
                                tag = AgentHomeTags.EMPTY,
                                art = if (statusMessage(status, profileRequired) == null) StateArt.Make else null,
                                title = stringResource(R.string.agent_home_empty_title),
                                body = statusMessage(status, profileRequired) ?: stringResource(R.string.agent_home_empty_body),
                                action = signInAction(status, actions, profileRequired) ?: (stringResource(R.string.session_new_chat) to actions.onCompose).takeIf { actions.canCompose },
                                modifier = Modifier.padding(top = stateTop),
                            )
                            pinnedSearch()
                        }
                        HomePhase.List -> AgentHomeList(
                            items = items,
                            state = listState,
                            modifier = if (sidebar != null) Modifier.graphicsLayer { alpha = listAlpha } else Modifier,
                            selected = sidebar?.selected,
                            onOpen = actions.onOpenConversation,
                            onOpenArtifacts = actions.onOpenArtifacts,
                            onOpenSpace = actions.onOpenSpace,
                            onOpenFeed = actions.onOpenFeed,
                            onOpenInbox = actions.onOpenInbox,
                            onOpenPlugins = actions.onOpenPlugins,
                            onOpenPipelines = actions.onOpenPipelines,
                            onOpenAutomations = actions.onOpenAutomations,
                            onOpenWidgets = actions.onOpenWidgets,
                            messaging = actions.messaging,
                            onOpenSurface = actions.onOpenSurface,
                            onHold = preview?.let { { row, source -> chatPreview.open(row, source) } },
                            adds = layout?.takeIf { it.folders }?.let { folders ->
                                actions.sectionAdds.let { HomeSectionAdds(it.onNewBot, it.onNewThread, it.messaging, onNewFolder = { folders.naming = emptyList() }) }
                            } ?: actions.sectionAdds,
                            layout = layout,
                            onArchive = archive,
                            onArchiveWorkspace = actions.onArchiveWorkspace?.let { { folder: AgentFeedRow.Folder -> confirmingArchive = folder } },
                            // The list starts under the glass bar and scrolls on beneath it.
                            contentPadding = PaddingValues(top = top),
                            // The notice is the list's first row (iOS ba0d7da0e): it comes and goes as a row does, the rows it
                            // pushes sliding with it, and a reader further down keeps their place.
                            header = run {
                                val banner = bannerText
                                val action = signInAction(status, actions, profileRequired)
                                val header: LazyListScope.() -> Unit = {
                                    // The sidebar's search at rest: the list's first row, scrolling with it under the bar.
                                    if (sidebar != null) item(key = "search", contentType = "search") {
                                        SidebarSearchField(
                                            open = false,
                                            query = "",
                                            onQueryChange = {},
                                            onOpen = { searching = true },
                                            onCancel = {},
                                            modifier = Modifier
                                                .padding(top = SidebarSpec.searchTop, bottom = SidebarSpec.searchGap)
                                                .graphicsLayer { alpha = if (searching) 0f else 1f },
                                        )
                                    }
                                    // The phone's: the same first row, a pill that travels into the header when tapped.
                                    if (phone) item(key = "search", contentType = "search") {
                                        HomeSearchRest(travel, searchAway, { searching = true }, Modifier.padding(bottom = HomeSearchSpec.below))
                                    }
                                    if (banner != null) item(key = "banner", contentType = "banner") {
                                        Banner(banner, action, if (reduceMotion) Modifier else Modifier.animateItem(BANNER_FADE_IN, BANNER_PLACEMENT, BANNER_FADE_OUT), calm = bannerCalm)
                                    }
                                    // The spaces' strip over the shown space's cards, which slide under it between spaces.
                                    if (layout != null && HOME_SPACES_SHOWN) item(key = "layout-strip", contentType = "layout-strip") {
                                        SpaceStrip(layout, actions.sectionAdds, Modifier.padding(top = AgentHomeSpec.contentTop))
                                    }
                                }
                                header
                            },
                            // Room for the last card to scroll clear of the compose button, or the sidebar's foot.
                            bottom = {
                                if (sidebar != null) Spacer(Modifier.height(SidebarSpec.listClearance()))
                                else Spacer(Modifier.windowInsetsPadding(WindowInsets.navigationBars).padding(bottom = AgentHomeSpec.fabClearance))
                            },
                        )
                    }
                }
                // A folder's asks: which one an entry goes into, and a folder's name.
                if (layout != null) FolderDialogs(layout)
                // An entry taken out (Undo) or a change refused, at the foot: beside the compose button, or over the sidebar's foot.
                if (layout != null && !searching) {
                    LayoutNotice(
                        layout,
                        Modifier
                            // Clear of compose (56 and the gap), and of the voice button where there is one.
                            .padding(start = AgentHomeSpec.fabMargin, end = if (sidebar == null) AgentHomeSpec.fabMargin + (56.dp + AgentHomeSpec.fabGap) * (if (actions.onVoice != null && actions.canCompose) 2 else 1) else AgentHomeSpec.fabMargin)
                            .then(if (sidebar != null) Modifier.padding(bottom = SidebarSpec.listClearance()) else Modifier.windowInsetsPadding(WindowInsets.navigationBars).padding(bottom = AgentHomeSpec.fabMargin + 4.dp)),
                    )
                }
                // While search is open the sidebar's field holds still at its rest, Cancel beside it, whatever the list did.
                if (sidebar != null && searching) {
                    SidebarSearchField(
                        open = true,
                        query = query,
                        onQueryChange = { query = it },
                        onOpen = {},
                        onCancel = closeSearch,
                        modifier = Modifier.padding(top = top + SidebarSpec.searchTop),
                    )
                }
                // The sidebar's results fade in over home, which stays exactly as it was under them, and fade away again.
                if (sidebar != null) AnimatedVisibility(
                    visible = searching,
                    enter = fadeIn(tween(AgentSearchSpec.FADE_MS, easing = EaseOut)),
                    exit = fadeOut(tween(AgentSearchSpec.FADE_MS, easing = EaseOut)),
                    modifier = Modifier.padding(top = resultsTop),
                ) {
                    Box(Modifier.fillMaxSize()) {
                        searchResults(0.dp)
                        scopeRow(Modifier)
                    }
                }
                // The sidebar's foot stands over home and search's results alike.
                if (sidebar != null) {
                    SidebarFootBar(if (feed.loaded && actions.canCompose) stringResource(R.string.agent_search_new_task) else null, actions.onSettings, compose, onVoice = actions.onVoice)
                }
            }
            } }
            if (!phone) {
                page()
            } else Box(Modifier.fillMaxSize()) {
                HomeSearchPage(travel, foot = barTop - GlassSpec.feather, page)
                // The foot's controls stay where they are while the results come over them.
                if (feed.loaded && actions.canCompose && !(searching && travel.arrived)) {
                    ComposeFab(actions.onCompose, AgentHomeTags.COMPOSE, stringResource(R.string.agent_search_new_task), onVoice = actions.onVoice)
                }
                if (searchAway) Box(Modifier.fillMaxSize().searchResultsFade(travel)) { searchResults(barTop - GlassSpec.feather) }
            }
        }
        // Over the bar too: the whole screen blurs under a held row's preview.
        if (preview != null) ChatPreviewOverlay(chatPreview, actions.onOpenConversation, menu = { row ->
                // The held row's own items, then Leave task or Archive where home offers it (a draft's is Discard).
                // In the new sidebar its Remove stands for both, as on iOS.
                layout?.holdActions(row.key).orEmpty() + actions.holdActions(row) + draftActions(row) + listOfNotNull(
                    archive?.takeIf { layout == null && !row.draft }?.let { run ->
                        when {
                            row.archive == null -> null
                            row.archive.leaves -> HoldAction(leaveTitle, Ionicon.ExitOutline) { run(row) }
                            else -> HoldAction(archiveTitle, Ionicon.ArchiveOutline, destructive = true) { run(row) }
                        }
                    },
                )
            }, content = preview)
        // Carrying a held row closes its preview: the row goes with the finger instead.
        WhenCarried(layout) { chatPreview.close() }
    }
    ArchiveWorkspaceDialog(
        confirming = confirmingArchive,
        onConfirm = { folder -> actions.onArchiveWorkspace?.let { archive -> coroutines.launch { archive(folder) } } },
        onDismiss = { confirmingArchive = null },
    )
}

/**
 * Archiving a worktree's workspace, after its row's Archive workspace:
 * "Archive “name”?" with what that does (its chats archived with it, the work
 * in it stopped, its folder deleted, and no way back), Cancel or Archive in
 * the error colour; the row and its chats then go at once (API.md,
 * `POST /v0/workspaces/:workspaceId/archive`).
 */
@Composable
private fun ArchiveWorkspaceDialog(
    confirming: AgentFeedRow.Folder?,
    onConfirm: (AgentFeedRow.Folder) -> Unit,
    onDismiss: () -> Unit,
) {
    if (confirming == null) return
    HappyAlert(
        Alert(
            title = stringResource(R.string.agent_home_archive_workspace_title, confirming.name),
            message = stringResource(R.string.agent_home_archive_workspace_message),
            buttons = listOf(
                AlertButton(stringResource(R.string.common_cancel)),
                AlertButton(stringResource(R.string.session_archive_action), destructive = true) { onConfirm(confirming) },
            ),
            cancelable = false,
        ),
        onDismiss = onDismiss,
    )
}

/** What home's page shows under the bar. */
private enum class HomePhase { Loading, Unavailable, Empty, List }

/** How long the typing rests before the daemon is asked (the design's ~120 ms). */
private const val SEARCH_DEBOUNCE_MS = 120L

/**
 * What a result the daemon found opens, as the phone's own row of the
 * same thing would: its conversation (a message's too), vault, the
 * artifact (a document's, a todo's list, an event's calendar) or vault
 * item. A project or worktree opens nothing,
 * as on home.
 */
private fun openHit(hit: SearchHit, actions: AgentHomeActions): (() -> Unit)? = when (hit) {
    is SearchHit.Agent -> { { actions.onOpenConversation(hit.agentId) } }
    // On a server with searchV2, on the message, lit (§4, §3.5).
    is SearchHit.Message -> {
        val place = hit.agentId?.let(com.slopus.happy.agent.HappyLink.MessagePlace::Agent) ?: hit.channelId?.let(com.slopus.happy.agent.HappyLink.MessagePlace::Channel)
        when {
            place == null -> null
            actions.onOpenMessage != null -> { { actions.onOpenMessage.invoke(place, hit.messageId) } }
            hit.agentId != null -> { { actions.onOpenConversation(hit.agentId) } }
            else -> actions.messaging?.let { messaging -> { messaging.onOpen(hit.channelId!!) } }
        }
    }
    is SearchHit.Task -> { { actions.onOpenConversation(hit.agentId) } }
    is SearchHit.Bot -> hit.agentId?.let { agentId -> { actions.onOpenConversation(agentId) } }
    is SearchHit.Automaton -> hit.agentId?.let { agentId -> { actions.onOpenConversation(agentId) } }
    // One the reader isn't in opens to read, with Join.
    is SearchHit.Channel -> actions.messaging?.let { messaging -> { messaging.onOpen(hit.channelId) } }
    is SearchHit.Document -> { { actions.onOpenArtifact(ArtifactRef(hit.surfaceId, 1, CollaborativeType.DOCUMENT, hit.name, followsLatest = true)) } }
    is SearchHit.Surface -> { { actions.onOpenSurface(AgentFeedRow.Surface(hit.surfaceId, hit.name, hit.surfaceType)) } }
    is SearchHit.Vault -> { { actions.onOpenTeamPage(AgentFeedRow.Vault(hit.vaultId, hit.name)) } }
    is SearchHit.Todo -> { { actions.onOpenArtifact(ArtifactRef(hit.surfaceId, 1, CollaborativeType.TODO, "", followsLatest = true)) } }
    is SearchHit.CalendarEvent -> { { actions.onOpenArtifact(ArtifactRef(hit.surfaceId, 1, CollaborativeType.CALENDAR, "", followsLatest = true)) } }
    is SearchHit.Space -> { { actions.onOpenSpace(hit.spaceId, hit.publishedVersion == null) } }
    is SearchHit.Artifact -> { { actions.onOpenArtifact(ArtifactRef(hit.artifactId, 1, hit.artifactType, hit.title, followsLatest = true)) } }
    is SearchHit.VaultFile -> { { actions.onOpenVaultItem(hit.vaultId, hit.fileId, false, hit.name) } }
    is SearchHit.VaultFolder -> { { actions.onOpenVaultItem(hit.vaultId, hit.folderId, true, hit.name) } }
    is SearchHit.User -> actions.onOpenPerson?.let { open -> { open(hit.userId) } }
    is SearchHit.ServerProject -> { { actions.onOpenTeamPage(AgentFeedRow.ServerProject(hit.projectId, hit.name, hit.icon)) } }
    // As a New Tab's Go to opens it, into the sidebar's recents whether or not it lists it; Plugins only its page.
    is SearchHit.Page -> when (hit.pageId) {
        "spaces" -> actions.onOpenSpaces
        "plugins" -> actions.onOpenPlugins
        "automations" -> actions.onOpenAutomations
        "widgets" -> { { actions.onOpenWidgets(null) } }
        "artifacts" -> actions.onOpenArtifacts
        "activity" -> actions.onOpenFeed
        "handbook" -> { { actions.onOpenTeamPage(AgentFeedRow.Handbook) } }
        "memory" -> { { actions.onOpenTeamPage(AgentFeedRow.Memory) } }
        "files" -> { { actions.onOpenTeamPage(AgentFeedRow.Files) } }
        else -> null
    }
    is SearchHit.Project, is SearchHit.Workspace -> null
}

/** Search's section headings and the kinds' names, in the person's language. */
@Composable
private fun rememberAgentSearchWords(): AgentSearchWords {
    val resources = LocalContext.current.resources
    val configuration = LocalConfiguration.current
    return remember(resources, configuration) {
        AgentSearchWords(
            actions = resources.getString(R.string.agent_search_actions),
            space = resources.getString(R.string.spaces_space),
            settings = resources.getString(R.string.settings_title),
            vault = resources.getString(R.string.vaults_kind),
            surfaceType = { type -> resources.getString(surfaceTypeName(type)) },
            artifactType = { type -> resources.getString(artifactTypeName(type)) },
            task = resources.getString(R.string.new_work_task),
            subtask = resources.getString(R.string.agent_page_subtask),
            bot = resources.getString(R.string.new_work_bot),
            chat = resources.getString(R.string.agent_search_kind_chat),
            shared = resources.getString(R.string.agent_search_kind_shared),
            done = resources.getString(R.string.todo_done),
            agent = resources.getString(R.string.agent_search_by_agent),
            people = resources.getString(R.string.agent_search_people),
            notJoined = resources.getString(R.string.agent_search_not_joined),
            taskNotJoined = resources.getString(R.string.agent_search_task_not_joined),
            automaton = resources.getString(R.string.search_kind_automaton),
            channel = resources.getString(R.string.search_kind_channel),
            directMessage = resources.getString(R.string.messaging_direct_message),
            archived = resources.getString(R.string.pipelines_archived),
            draft = resources.getString(R.string.pins_draft),
            project = resources.getString(R.string.share_kind_project),
            page = { pageId -> pageName(pageId)?.let(resources::getString) },
        )
    }
}

/** One of the app's own pages' name, as home's row and a New Tab's Go to say it. */
private fun pageName(pageId: String): Int? = when (pageId) {
    "spaces" -> R.string.spaces_title
    "plugins" -> R.string.plugins_title
    "automations" -> R.string.automations_title
    "widgets" -> R.string.widgets_title
    "artifacts" -> R.string.artifacts_title
    "activity" -> R.string.feed_title
    "handbook" -> R.string.handbook_title
    "memory" -> R.string.memory_title
    "files" -> R.string.vaults_files_title
    else -> null
}

/** A Surface kind's name (desktop's `surfaceTypeLabel`), which a query finds it by too. */
private fun surfaceTypeName(type: String): Int = when (type) {
    "system_monitor" -> R.string.agent_search_kind_system_monitor
    "vault" -> R.string.vaults_kind
    "chat" -> R.string.agent_search_kind_chat
    else -> R.string.agent_search_kind_shared
}

/** An artifact type's name (desktop's `happyAgentArtifactTypeLabel`). */
private fun artifactTypeName(type: String): Int = when (type) {
    "markdown" -> R.string.agent_search_kind_markdown
    "html" -> R.string.agent_search_kind_web_page
    "image" -> R.string.agent_search_kind_image
    "image_series" -> R.string.agent_search_kind_image_series
    "video" -> R.string.agent_search_kind_video
    "document" -> R.string.artifact_kind_document
    CollaborativeType.DOCUMENT -> R.string.agent_search_kind_document
    CollaborativeType.TODO -> R.string.agent_search_kind_todo
    CollaborativeType.CALENDAR -> R.string.agent_search_kind_calendar
    "gen_ui" -> R.string.artifact_kind_gen_ui
    "model" -> R.string.artifact_kind_model
    else -> R.string.agent_search_kind_artifact
}

/**
 * The quick actions and settings search offers, and where each goes. The
 * settings are the connection's settings rows ([agentSettingsIndex], iOS's
 * `SettingsIndex.computer`): one opens its page at the row, flashing it.
 */
@Composable
private fun rememberSearchEntries(actions: AgentHomeActions, endSearch: () -> Unit): Pair<List<AgentSearchEntry>, List<AgentSearchEntry>> {
    val end by rememberUpdatedState(endSearch)
    val newTask = stringResource(R.string.agent_search_new_task)
    val newTaskPicture = stringResource(R.string.agent_search_new_task_picture)
    val connect = stringResource(R.string.agent_search_connect_agent)
    val scan = stringResource(R.string.onboarding_scan_button)
    val openSettings = stringResource(R.string.agent_search_open_settings)
    val index = agentSettingsIndex(projectsAvailable = actions.projectsAvailable, notificationsAvailable = actions.notificationsAvailable, providerAccountsAvailable = actions.providerAccountsAvailable, cloud = actions.cloudSettingsAvailable, billingAvailable = actions.billingAvailable, hideSubtasksAvailable = actions.hideSubtasksAvailable, receiptsAvailable = actions.receiptsAvailable, serverAvailable = actions.serverAvailable, clientToolsAvailable = actions.clientToolsAvailable, locationAvailable = actions.locationAvailable)
    return remember(actions, newTask, newTaskPicture, connect, scan, openSettings, index) {
        // happy-ios HomeViewController.quickActions (7a605f6ce). Connect and Scan both open the
        // scanner here: Android's one Add scanner takes a computer's, a terminal's or an agent's code.
        listOfNotNull(
            // New work takes the screen, so the search gives it back first.
            AgentSearchEntry("new-work", newTask, Ionicon.Add) { end(); actions.onCompose() }.takeIf { actions.canCompose },
            AgentSearchEntry("new-work-picture", newTaskPicture, Ionicon.ImageOutline) { end(); actions.onComposeWithPicture() }.takeIf { actions.canCompose },
            AgentSearchEntry("connect-agent", connect, Ionicon.LaptopOutline, actions.onAdd),
            AgentSearchEntry("scan", scan, Ionicon.QrCodeOutline, actions.onAdd),
            AgentSearchEntry("settings", openSettings, Ionicon.SettingsOutline, actions.onSettings),
        ) to index.filter { it.place != AgentSettingsPlace.Ask || actions.canAskChief }.map { row -> AgentSearchEntry(row.id, row.title, row.icon) { actions.onSettingsRow(row) } }
    }
}

/** What a library theme recolours of compose; left out, it is Material's button in Happy's neutrals. */
internal object ComposeFabTokens {
    val fill = RoleToken("ComposeFab.container", "fab-background", LightColors.surfaceHighest, DarkColors.surfaceHighest)
    val icon = RoleToken("ComposeFab.icon", "fab-icon", LightColors.text, DarkColors.text)
    val all = listOf(fill, icon)
}

/**
 * A home's compose: a floating button at the bottom end of the content
 * column (so on a tablet it stays with the rows), clear of the navigation
 * bar. Put it last in a box over the page. With [onVoice], an agent
 * connection's home has the voice call's button immediately left of it,
 * the same size, [AgentHomeSpec.fabGap] apart (iOS's toolbar item beside
 * compose), wearing the three bars ([VoiceGlyph]).
 */
@Composable
internal fun BoxScope.ComposeFab(onClick: () -> Unit, tag: String, label: String = stringResource(R.string.session_new_chat), onVoice: (() -> Unit)? = null) {
    Box(Modifier.align(Alignment.BottomCenter).contentMaxWidth(LocalWindowLayout.current)) {
        Row(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .windowInsetsPadding(WindowInsets.navigationBars)
                .padding(AgentHomeSpec.fabMargin),
            horizontalArrangement = Arrangement.spacedBy(AgentHomeSpec.fabGap),
        ) {
            if (onVoice != null) {
                val voiceLabel = stringResource(R.string.call_start)
                FloatingActionButton(onClick = onVoice, modifier = Modifier.testTag(AgentHomeTags.VOICE).semantics { contentDescription = voiceLabel }) {
                    VoiceGlyph(24.dp, LocalContentColor.current)
                }
            }
            // The call's press of compose ([VoiceTouch]): its light inside the button, and the button's own press.
            val voice = rememberVoiceTouchSource()
            val shape = FloatingActionButtonDefaults.shape
            FloatingActionButton(onClick = onClick, modifier = Modifier.testTag(tag), shape = shape, interactionSource = voice,
                containerColor = HappyTheme.colors.themed("fab-background") ?: FloatingActionButtonDefaults.containerColor,
                contentColor = HappyTheme.colors.themed("fab-icon") ?: contentColorFor(FloatingActionButtonDefaults.containerColor)) {
                Box(Modifier.size(56.dp).voiceTouch(CallControl.Compose, shape, voice), contentAlignment = Alignment.Center) {
                    Icon(Ionicon.Add, 24.dp, LocalContentColor.current, contentDescription = label)
                }
            }
        }
    }
}

@Composable
private fun statusMessage(status: AgentLinkStatus, profileRequired: Boolean = false): String? = when (status) {
    AgentLinkStatus.Revoked -> stringResource(R.string.agent_home_revoked)
    AgentLinkStatus.UpdateRequired -> stringResource(R.string.agent_home_update_required)
    AgentLinkStatus.SignInRequired -> stringResource(if (profileRequired) R.string.team_server_profile_required else R.string.team_server_error_sign_in_required)
    else -> null
}

/**
 * What home's notice says of a Sync all the person asked for: how far it is, then for a few
 * seconds how it ended. The app's own passes say nothing there; their button's ring shows them.
 */
@Composable
private fun rememberSyncNotice(progress: ChatSyncProgress): SyncNotice? {
    var ended by remember { mutableStateOf<ChatSyncProgress?>(null) }
    LaunchedEffect(progress.running, progress.finishedAt) {
        if (progress.running || !progress.asked || progress.finishedAt == null) return@LaunchedEffect
        ended = progress
        delay(SYNC_NOTICE_MS)
        ended = null
    }
    return when {
        progress.running && progress.asked && progress.total > 0 -> SyncNotice(stringResource(R.string.agent_home_syncing, progress.done, progress.total), failed = false)
        progress.running -> null
        ended == null -> null
        ended!!.failed > 0 -> SyncNotice(stringResource(R.string.agent_home_sync_failed), failed = true)
        else -> SyncNotice(stringResource(R.string.agent_home_synced), failed = false)
    }
}

/** [rememberSyncNotice]'s words; a pass with chats it couldn't read reads as a problem, the rest as news. */
private data class SyncNotice(val text: String, val failed: Boolean)

private const val SYNC_NOTICE_MS = 4_000L

/**
 * The notice heading home's list: why the agent can't be reached until
 * something is done, or the computer's refusal of something done here (iOS
 * SyncEngine's `notice`). A link that is only on its way says so in the
 * title alone ([BarTitle]).
 */
@Composable
private fun noticeMessage(status: AgentLinkStatus, profileRequired: Boolean, refusal: String?): String? =
    statusMessage(status, profileRequired) ?: refusal?.takeIf { it.isNotBlank() }?.let { LocalResources.current.refusalText(it) }

/** Kept away by something other than the network, which [statusMessage] says: the link waits on the person. */
private val AgentLinkStatus.needsAction: Boolean
    get() = this == AgentLinkStatus.Revoked || this == AgentLinkStatus.UpdateRequired || this == AgentLinkStatus.SignInRequired

/** The notice row's motion, the rows' own ([agentHomeRows]). */
private val BANNER_FADE_IN = tween<Float>(180)
private val BANNER_PLACEMENT = tween<IntOffset>(220)
private val BANNER_FADE_OUT = tween<Float>(140)

/** A team server's "Sign in again", while its sign-in has expired. */
@Composable
private fun signInAction(status: AgentLinkStatus, actions: AgentHomeActions, profileRequired: Boolean): Pair<String, () -> Unit>? =
    if (status == AgentLinkStatus.SignInRequired) stringResource(if (profileRequired) R.string.team_server_add_name else R.string.team_server_sign_in_again) to actions.onSignIn else null

/**
 * The list's first row: why the agent can't be reached (removed, too new, not answering), or, [calm],
 * how a Sync all goes, in the secondary container's colors with the sync glyph.
 */
@Composable
private fun Banner(text: String, action: Pair<String, () -> Unit>? = null, modifier: Modifier = Modifier, calm: Boolean = false) {
    val scheme = MaterialTheme.colorScheme
    val container = if (calm) scheme.secondaryContainer else scheme.errorContainer
    val content = if (calm) scheme.onSecondaryContainer else scheme.onErrorContainer
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .background(container, MaterialTheme.shapes.medium)
            .padding(16.dp)
            .testTag(AgentHomeTags.BANNER),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (calm) Ionicon.SyncOutline else Ionicon.AlertCircleOutline, 24.dp, content)
        Spacer(Modifier.size(16.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = content, modifier = Modifier.weight(1f, fill = false))
        action?.let { (label, onClick) ->
            Spacer(Modifier.size(8.dp))
            androidx.compose.material3.TextButton(onClick = onClick, modifier = Modifier.testTag(AgentHomeTags.BANNER_ACTION)) {
                Text(label, color = content)
            }
        }
    }
}

/**
 * [AgentHomeScreen] for the agent connection [id], from its session
 * ([AppGraph.agentSessions]): the cached home at once, then live.
 */
@Composable
fun AgentHome(
    graph: AppGraph,
    id: String,
    onOpenConversation: (agentId: String) -> Unit,
    onCompose: () -> Unit,
    onSettings: () -> Unit,
    onSettingsRow: (AgentSettingsRow) -> Unit,
    onComposeWithPicture: () -> Unit = onCompose,
    onOpenArtifacts: () -> Unit = {},
    onOpenSpaces: () -> Unit = {},
    onOpenSpace: (String, Boolean) -> Unit = { _, _ -> },
    onOpenSurface: (AgentFeedRow.Surface) -> Unit = {},
    onOpenArtifact: (ArtifactRef) -> Unit = {},
    onOpenFeed: () -> Unit = {},
    onOpenInbox: () -> Unit = {},
    /** Opens a conversation of this connection on one of its messages ([com.slopus.happy.ui.conversation.openMessage]). */
    onOpenMessage: (com.slopus.happy.agent.HappyLink.Message) -> Unit = {},
    /** Signs the team server at [server] in again ([AgentConnection.server]). */
    onSignIn: (server: String) -> Unit = {},
    onOpenPlugins: () -> Unit = {},
    onOpenPipelines: () -> Unit = {},
    onOpenVaultItem: (vaultId: String, itemId: String, folder: Boolean, name: String) -> Unit = { _, _, _, _ -> },
    /** Opens a team member's profile, which only a Happy Cloud server has. */
    onOpenPerson: (userId: String) -> Unit = {},
    /** Where home's Channels and Direct messages go, on a server with Happy Messaging. */
    messaging: com.slopus.happy.ui.messaging.MessagingHomeNavigation? = null,
    /** Opens the Chief of Staff with words already in its composer ([com.slopus.happy.ui.conversation.openChiefOfStaff]). */
    onAskChief: ((prefix: String) -> Unit)? = null,
    onOpenAutomations: () -> Unit = {},
    onOpenWidgets: (String?) -> Unit = {},
    /** Handbook, Memory or Files, by its place row. */
    onOpenTeamPage: (AgentFeedRow) -> Unit = {},
    /** Where a widget's card on home opens what its buttons name. */
    widgetHost: @Composable (com.slopus.happy.agent.AgentSession) -> com.slopus.happy.ui.widgets.WidgetHost,
) {
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val connection = agents.firstOrNull { it.id == id } ?: return
    // A team server whose session ended shows its Sign in and nothing else; signed in again, a new session opens.
    if (connection.sessionEnded || connection.needsKeptCloudProfile) {
        AgentSignedOutHome(
            name = connection.name.takeIf { it.isNotBlank() } ?: stringResource(R.string.account_kind_agent),
            accounts = rememberAccountMenu(graph),
            onSwitchAccount = rememberHomeAccountSwitch(graph),
            onAdd = com.slopus.happy.ui.home.rememberConnectAction(),
            onSignIn = { connection.server?.let(onSignIn) },
            needsProfile = connection.needsKeptCloudProfile,
        )
        return
    }
    // A Happy Cloud server that bans its member: that, still signed in. A waitlisted one is never open (its waitlist page shows it).
    if (connection.access == com.slopus.happy.connection.ServerAccess.Banned) {
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        AgentRestrictedHome(
            name = connection.name.takeIf { it.isNotBlank() } ?: stringResource(R.string.account_kind_agent),
            access = connection.access,
            accounts = rememberAccountMenu(graph),
            onSwitchAccount = rememberHomeAccountSwitch(graph),
            onAdd = com.slopus.happy.ui.home.rememberConnectAction(),
            onCheck = { scope.launch { graph.agentConnections.recheckAccess(id) } },
        )
        return
    }
    // Paired just now with a computer still being set up, or a Happy Cloud server whose setup was handed to a computer:
    // its home waits for that, and opens by itself once it is done.
    if (connection.awaitsSetup) {
        val session = remember(id) { graph.agentSessions.session(id) }
        val status = session?.status?.collectAsStateWithLifecycle()?.value
        // Removed, too new or signed out comes first: home says that itself.
        if (session != null && status != null && !status.needsAction) {
            val said by session.setupCompleted.collectAsStateWithLifecycle()
            val updating by session.homeUpdating.collectAsStateWithLifecycle()
            val draining by session.draining.collectAsStateWithLifecycle()
            val scope = androidx.compose.runtime.rememberCoroutineScope()
            AgentSetupWaitHome(
                name = connection.name.takeIf { it.isNotBlank() } ?: stringResource(R.string.account_kind_agent),
                link = rememberShownLinkState(status.linkState(updating, rememberNetworkPath(), draining)),
                waiting = said == false,
                accounts = rememberAccountMenu(graph),
                onSwitchAccount = rememberHomeAccountSwitch(graph),
                onAdd = com.slopus.happy.ui.home.rememberConnectAction(),
                // Asked only of a computer that is answering; one being reached says so in the bar.
                onCheck = {
                    // Session-aware Cloud handoffs poll in their driver, including while SSE is reconnecting.
                    if (session.onboarding?.answered?.value?.desktopHandoff == null && session.status.value == AgentLinkStatus.Connected) session.checkSetup()
                },
                onOpen = { scope.launch { session.openWithoutSetup() } },
                cloud = session.onboarding != null,
            )
            return
        }
    }
    SignedInAgentHome(graph, id, agents, onOpenConversation, onCompose, onSettings, onSettingsRow, onComposeWithPicture, onOpenArtifacts, onOpenSpace, onOpenSurface, onOpenArtifact, onOpenFeed, onSignIn, onOpenPlugins, onOpenPipelines, onOpenVaultItem, onOpenPerson, messaging, onAskChief, onOpenInbox, onOpenMessage, onOpenAutomations, onOpenWidgets, onOpenTeamPage, widgetHost, onOpenSpaces)
}

/**
 * Home's bar start: with the drawer (Steve) its ☰ first, then the
 * account's picture, which still switches; without, the picture alone.
 * Every home of an agent connection wears it, signed in or not.
 */
@Composable
internal fun AgentHomeLeading(
    drawer: Boolean,
    accounts: AccountMenu,
    onSwitchAccount: (String) -> Unit,
    onAdd: () -> Unit,
) {
    if (drawer) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            DrawerButton()
            AccountMenuButton(accounts, onSwitchAccount, onAdd)
        }
    } else {
        AccountMenuButton(accounts, onSwitchAccount, onAdd)
    }
}

/**
 * Home for a team server whose session ended ([AgentConnection.sessionEnded]):
 * the account menu to go elsewhere, the server's name, and Sign in again.
 * Nothing of the server shows, as nothing of it is kept.
 */
@Composable
fun AgentSignedOutHome(
    name: String,
    accounts: AccountMenu,
    onSwitchAccount: (String) -> Unit,
    onAdd: () -> Unit,
    onSignIn: () -> Unit,
    needsProfile: Boolean = false,
) {
    val ground = HappyTheme.colors.surface
    GlassBarLayout(
        modifier = Modifier.fillMaxSize().background(ground),
        ground = ground,
        feathered = false,
        bar = {
            AgentTopBar(
                tag = AgentHomeTags.BAR,
                container = ground,
                navigationIcon = { AgentHomeLeading(LocalMainPanel.current?.drawer == true, accounts, onSwitchAccount, onAdd) },
                title = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(AgentHomeTags.TITLE)) },
                inset = HomeCardSpec.inset,
            )
        },
    ) { barTop -> HomeAnnouncementArea(barTop) { top ->
        StatePage(
            tag = AgentHomeTags.SIGNED_OUT,
            icon = Ionicon.LogIn,
            title = null,
            body = stringResource(if (needsProfile) R.string.team_server_profile_required else R.string.team_server_error_sign_in_required),
            action = stringResource(if (needsProfile) R.string.team_server_add_name else R.string.team_server_sign_in_again) to onSignIn,
            modifier = Modifier.padding(top = top - GlassSpec.feather),
        )
    } }
}

/**
 * Back to home when the open connection [connectionId]'s team server
 * session ends with a page of it over home: none stays up, as nothing of
 * it is kept. Connecting another account belongs to the app. Wait until
 * that flow leaves before clearing the old server's pages. So too
 * when its Happy Cloud server refuses its member ([AgentConnection.access]):
 * home says why.
 */
@Composable
internal fun SessionEndedEffect(graph: AppGraph, nav: NavHostController, connectionId: String?) {
    if (connectionId == null) return
    LaunchedEffect(graph, nav, connectionId) {
        graph.agentConnections.accounts
            .map { list -> list.firstOrNull { it.id == connectionId }?.let { it.sessionEnded || it.access != com.slopus.happy.connection.ServerAccess.Active } == true }
            .distinctUntilChanged()
            .drop(1)
            .collectLatest { ended ->
                if (!ended) return@collectLatest
                // A successful switch disposes this stack. Renewing this session cancels the wait.
                nav.backStackEntries.first { stack -> stack.none { it.destination.connectingAccount } }
                if (nav.currentDestination?.hasRoute<HomeRoute>() == false) nav.popBackStack<HomeRoute>(inclusive = false)
            }
    }
}

/** Roots of sign-in flows. A server's own onboarding still requires that server's session. */
private val NavDestination.connectingAccount: Boolean
    get() = hasRoute<ConnectRoute>() || hasRoute<ServersRoute>() || hasRoute<ComputerRoute>() || hasRoute<CloudRoute>() || hasRoute<CloudInviteRoute>() ||
        hasRoute<ServerSignInRoute>() || hasRoute<PhoneSignInRoute>() || hasRoute<PairingRoute>() ||
        hasRoute<CloudWaitlistRoute>()

@Composable
private fun SignedInAgentHome(
    graph: AppGraph,
    id: String,
    agents: List<AgentConnection>,
    onOpenConversation: (agentId: String) -> Unit,
    onCompose: () -> Unit,
    onSettings: () -> Unit,
    onSettingsRow: (AgentSettingsRow) -> Unit,
    onComposeWithPicture: () -> Unit,
    onOpenArtifacts: () -> Unit,
    onOpenSpace: (String, Boolean) -> Unit,
    onOpenSurface: (AgentFeedRow.Surface) -> Unit,
    onOpenArtifact: (ArtifactRef) -> Unit,
    onOpenFeed: () -> Unit,
    onSignIn: (server: String) -> Unit,
    onOpenPlugins: () -> Unit,
    onOpenPipelines: () -> Unit,
    onOpenVaultItem: (vaultId: String, itemId: String, folder: Boolean, name: String) -> Unit,
    onOpenPerson: (userId: String) -> Unit,
    messagingNavigation: com.slopus.happy.ui.messaging.MessagingHomeNavigation?,
    onAskChief: ((prefix: String) -> Unit)?,
    onOpenInbox: () -> Unit,
    onOpenMessage: (com.slopus.happy.agent.HappyLink.Message) -> Unit,
    onOpenAutomations: () -> Unit,
    onOpenWidgets: (String?) -> Unit,
    onOpenTeamPage: (AgentFeedRow) -> Unit,
    widgetHostOf: @Composable (com.slopus.happy.agent.AgentSession) -> com.slopus.happy.ui.widgets.WidgetHost,
    onOpenSpaces: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val newBotAsk = stringResource(R.string.sidebar_new_bot_ask)
    val session = remember(id) { graph.agentSessions.session(id) } ?: return
    val people by session.people.collectAsStateWithLifecycle()
    val home by session.feed.collectAsStateWithLifecycle()
    val feed = com.slopus.happy.ui.spaces.withOpenedSpaces(home, id)
    val status by session.status.collectAsStateWithLifecycle()
    val updating by session.homeUpdating.collectAsStateWithLifecycle()
    val draining by session.draining.collectAsStateWithLifecycle()
    val notice by session.notice.collectAsStateWithLifecycle()
    val settings by graph.settings.settings.collectAsStateWithLifecycle()
    val link = rememberShownLinkState(status.linkState(updating, rememberNetworkPath(), draining))
    // Fully drawn (cold start's timeToFullDisplay, research/cold-start.md): home past its loader.
    ReportDrawnWhen { feed.loaded || status != AgentLinkStatus.Connecting }
    com.slopus.happy.diagnostics.TimingMark("home.rows", feed.loaded)
    // Connected, with home's P0 read in (homeUpdating spans the snapshot).
    com.slopus.happy.diagnostics.TimingMark("home.current", feed.loaded && status == AgentLinkStatus.Connected && !updating)
    val add = LocalAddFlow.current
    val switchAccount = rememberHomeAccountSwitch(graph)
    val microphone = rememberMicrophonePermission()
    val voice = remember(graph, id, microphone) { { graph.calls.start(id) { microphone.request().granted } } }
    if (BuildConfig.DEBUG) CallLaunchHooks(graph, voice)
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val canCompose = permissions.canWrite
    val canAskChief = permissions.allows(com.slopus.happy.agent.Permission.BOTS_MANAGE)
    // From the bots themselves, not home's rows: a hidden bot may be the Chief of Staff.
    val hideSubtasksAvailable = session.hideSubtasksAvailable.collectAsStateWithLifecycle().value
    val features = session.client.conversationFeatures.collectAsStateWithLifecycle().value
    val receiptsAvailable = features.readReceipts
    val locationAvailable = features.userLocation
    val serverAvailable = receiptsAvailable && permissions.owner
    val clientToolsAvailable = com.slopus.happy.ui.clienttools.clientToolsAvailable(graph, session.connectionId, session)
    val hasChief = session.catalog.collectAsStateWithLifecycle().value.bots.values.any { it.string("systemKey") == "chief_of_staff" && !it.isArchived() }
    // A bot's name and picture, in the picker tasks, Spaces and channels open.
    val botActions = com.slopus.happy.ui.bots.rememberBotRowActions(
        session,
        session.entityPicturesAvailable.collectAsStateWithLifecycle().value && session.entityIconsAvailable.collectAsStateWithLifecycle().value,
    )
    // A task's own icon, where the server keeps them.
    val taskIcons = rememberTaskIconActions(session, session.entityAvatarsAvailable.collectAsStateWithLifecycle().value, session.entityIconsAvailable.collectAsStateWithLifecycle().value)
    val providerSignIn by session.providerSignInAvailable.collectAsStateWithLifecycle()
    val billingAvailable by session.billingAvailable.collectAsStateWithLifecycle()
    val billing = billingAvailable && permissions.allows(com.slopus.happy.agent.Permission.PAYMENTS_MANAGE)
    val connect = com.slopus.happy.ui.home.rememberConnectAction()
    val push = servesPush(graph, id)
    val chatSync by session.chatSync.progress.collectAsStateWithLifecycle()
    val syncNotice = rememberSyncNotice(chatSync)
    val (messagingRows, messagingNotice) = com.slopus.happy.ui.messaging.rememberMessagingRowActions(session, permissions, messagingNavigation)
    val listState = rememberAgentHomeListState(graph, id)
    LaunchedEffect(session, listState) {
        snapshotFlow {
            listState.layoutInfo.visibleItemsInfo.mapNotNull { item ->
                (item.key as? String)?.takeIf { it.startsWith("agent-") }?.removePrefix("agent-")
            }
        }.collect { session.visibleChats(it) }
    }
    // The new sidebar where the server keeps one: home's rows as its entries, and its layout over them.
    val layoutAvailable by session.sidebarLayoutAvailable.collectAsStateWithLifecycle()
    val widgets by session.widgets.state.collectAsStateWithLifecycle()
    // A Happy Cloud server's projects are its tabs too, where its config turns them on.
    val serverProjects = (session.serverProjects?.projects ?: remember { kotlinx.coroutines.flow.MutableStateFlow(null) }).collectAsStateWithLifecycle().value
    val sidebarState = session.sidebarLayout.state.collectAsStateWithLifecycle().value
    val placed = remember(sidebarState.spaces, sidebarState.folders) { sidebarPlaced(sidebarState.spaces, sidebarState.folders) }
    fun idsOf(kind: String) = placed.filter { it.startsWith("$kind:") }.map { it.substringAfter(':') }
    // A project the sidebar places that the list doesn't hold yet (an agent made it a moment ago, its `sidebar.updated`
    // ahead of `projects.changed`): the list is read again, so its tab shows.
    val placedProjects = remember(placed) { idsOf("project").toSet() }
    LaunchedEffect(placedProjects, serverProjects != null) { session.serverProjects?.want(placedProjects) }
    // Artifacts, vaults and subtasks' conversations stand in the sidebar too: named from the catalogs, else read by ID.
    val artifactCatalog by session.artifacts.state.collectAsStateWithLifecycle()
    val vaultList by session.vaultList.collectAsStateWithLifecycle()
    val references by session.references.references.collectAsStateWithLifecycle()
    val artifactsById = remember(artifactCatalog.items, references.summaries) { references.summaries + artifactCatalog.items.associateBy { it.id } }
    LaunchedEffect(placed, artifactsById, references) { session.references.readEntries(idsOf("artifact"), idsOf("agent"), artifactsById.keys) }
    val computers = session.links?.computers?.collectAsStateWithLifecycle()?.value
    val linkRows = remember(references.links, sidebarState.links, computers) { if (references.links) sidebarLinkRows(sidebarState.links, computers) else emptyMap() }
    val entryRows = remember(placed, artifactsById, vaultList, references, feed, linkRows) {
        sidebarEntryRows(placed, artifactsById, vaultList, { id ->
            references.agents[id]?.label ?: (references.agentTitles[id] as? com.slopus.happy.references.References.AgentTitle.Ready)?.title
        }, feed, linkRows)
    }
    val blocks = remember(feed, widgets, serverProjects, entryRows) { HomeLayoutBlocks.of(feed, widgets?.widgets.orEmpty(), serverProjects.orEmpty(), entryRows) }
    val splitsAvailable by session.sidebarSplitsAvailable.collectAsStateWithLifecycle()
    val foldersAvailable by session.sidebarFoldersAvailable.collectAsStateWithLifecycle()
    // A folder's Copy link: its share link, which anyone on the server opens to add it to their sidebar.
    val linkContext = LocalContext.current
    val folderLink: (String) -> Unit = remember(graph, id, linkContext) {
        { folderId -> shareLink(graph, id, com.slopus.happy.agent.HappyLink.Folder(folderId))?.let { com.slopus.happy.ui.home.copyToClipboard(linkContext, it) } }
    }
    // A folder's Share…: people picked on the server, where it shares folders (`capabilities.sidebarFolderShares`).
    val folderSharesAvailable = session.sidebarFolderSharesAvailable.collectAsStateWithLifecycle().value && session.sharesAvailable.collectAsStateWithLifecycle().value
    var sharingFolder by remember { mutableStateOf<com.slopus.happy.sidebar.SidebarFolder?>(null) }
    // The picker a project's, a folder's and home's other entries' Edit opens.
    val projectEdits = com.slopus.happy.ui.connection.rememberEntityAvatarEdits(session)
    // A folder's Edit, name and picture, where the server keeps one (`capabilities.sidebarFolderAvatars`).
    val folderAvatarsAvailable by session.sidebarFolderAvatarsAvailable.collectAsStateWithLifecycle()
    val layout = rememberHomeLayout(
        session.sidebarLayout, layoutAvailable, listState, blocks, separates = splitsAvailable, folders = foldersAvailable, folderLink = folderLink,
        folderShare = remember(folderSharesAvailable) { if (folderSharesAvailable) { folder -> sharingFolder = folder } else null },
        folderSeen = remember(session) { { folderId -> session.shares.seen(com.slopus.happy.shares.ShareItem.Folder(folderId)) } },
        folderEdit = remember(session, projectEdits, folderAvatarsAvailable) {
            if (folderAvatarsAvailable) { folder, row -> editFolder(projectEdits, session.sidebarLayout, folder, row) } else null
        },
    )
    sharingFolder?.let { folder ->
        val people by session.people.collectAsStateWithLifecycle()
        com.slopus.happy.ui.shares.SharePeopleDialog(
            title = folder.name,
            people = people.values.toList(),
            me = session.catalog.collectAsStateWithLifecycle().value.userId,
            onShare = { userIds, message -> session.shares.share(com.slopus.happy.shares.ShareItem.Folder(folder.id), userIds, message) },
        ) { sharingFolder = null }
    }
    // A widget's creator or a server owner deletes it from its sidebar menu, asked first.
    val me = session.catalog.collectAsStateWithLifecycle().value.userId
    var deleting by remember { mutableStateOf<com.slopus.happy.widgets.Widget?>(null) }
    // A Happy Cloud server's projects: moved in their section, and renamed or given an icon by their owner (the picker's own flow).
    val editProjectWords = stringResource(R.string.entity_icon_edit)
    val openedSpaces = com.slopus.happy.ui.spaces.LocalOpenedSpaces.current
    val sharedSpaces = remember(feed) { feed.rows.mapNotNull { ((it as? AgentFeedRow.Shared)?.item as? com.slopus.happy.shares.ShareItem.Space)?.id } }
    val entryScope = rememberCoroutineScope()
    val entryEdits = rememberEntryEdits(session, projectEdits, artifactsById, sharedSpaces) {
        session.shares.refresh()
        openedSpaces?.let { opened -> entryScope.launch { opened.refresh(read = com.slopus.happy.spaces.SpacesClient(session.client)::read) } }
    }
    val projectActions = session.serverProjects?.let { store ->
        remember(store, projectEdits) {
            ServerProjectActions(store::move, store::editable) { id ->
                store.projects.value?.firstOrNull { it.id == id }?.let { project -> com.slopus.happy.ui.serverprojects.editServerProject(projectEdits, store, project) }
            }
        }
    }
    var deleteFailure by remember { mutableStateOf<String?>(null) }
    val deleteScope = rememberCoroutineScope()
    if (layout != null) {
        val currentWidgets by rememberUpdatedState(widgets)
        val currentPermissions by rememberUpdatedState(permissions)
        layout.widgetDeletable = { key -> currentWidgets?.deletable(key, me, currentPermissions.owner, currentPermissions.gated) != null }
        layout.deleteWidget = { key -> deleting = currentWidgets?.deletable(key, me, currentPermissions.owner, currentPermissions.gated) }
        // A Space, an automaton, an artifact or a vault: Edit, greyed where it isn't the person's; a project's tab, its owner's alone.
        layout.onHeld = entryEdits::held
        layout.entryActions = entryActions@{ key ->
            entryEdits.actions(key).takeIf { it.isNotEmpty() }?.let { return@entryActions it }
            val actions = projectActions ?: return@entryActions emptyList()
            val projectId = key.removePrefix(com.slopus.happy.sidebar.SidebarItem.project(""))
            if (key == projectId || !actions.editable(projectId)) emptyList()
            else listOf(HoldAction(editProjectWords, Ionicon.CreateOutline) { actions.edit(projectId) })
        }
    }
    deleting?.let { widget ->
        com.slopus.happy.ui.components.HappyAlert(
            com.slopus.happy.ui.components.Alert(
                stringResource(R.string.widgets_delete_confirm, widget.name),
                stringResource(R.string.widgets_delete_body),
                listOf(
                    com.slopus.happy.ui.components.AlertButton(stringResource(R.string.common_cancel)),
                    com.slopus.happy.ui.components.AlertButton(stringResource(R.string.widgets_delete), destructive = true) {
                        deleteScope.launch {
                            runCatching { session.widgets.delete(widget.id) }.onFailure { deleteFailure = it.message.orEmpty() }
                        }
                    },
                ),
            ),
        ) { deleting = null }
    }
    deleteFailure?.let { message ->
        com.slopus.happy.ui.components.HappyAlert(
            com.slopus.happy.ui.components.Alert(stringResource(R.string.widgets_delete_failed), message.ifBlank { null }, listOf(com.slopus.happy.ui.components.AlertButton("OK"))),
        ) { deleteFailure = null }
    }
    // What is opened from here is visited in the new sidebar as every page is, as it opens (SidebarVisitsEffect).
    val messaging = messagingRows
    // A tile has no row of its own to add its bot's, task's or channel's Edit.
    layout?.tileActions = { row ->
        when (row) {
            is AgentFeedRow.Conversation -> botActions.actions(row) + taskIcons.actions(row)
            is AgentFeedRow.Channel -> listOfNotNull(messaging?.edit(row, editProjectWords))
            else -> emptyList()
        }
    }
    // Every conversation's hold shares it: the share sheet on its link, saying what it is.
    val shareSheet = com.slopus.happy.ui.shares.LocalShareSheet.current
    val shareWord = stringResource(R.string.media_export_share)
    val shareHold: (AgentFeedRow.Conversation) -> HoldAction? = remember(shareSheet, shareWord) {
        { row ->
            shareSheet?.let { sheet ->
                HoldAction(shareWord, Ionicon.Share) {
                    val role = com.slopus.happy.ui.conversation.agentKind(row, null, null)?.shareRole()
                    sheet.open(com.slopus.happy.ui.shares.Shareable(com.slopus.happy.agent.HappyLink.Reference(com.slopus.happy.agent.HappyReferenceKind.Agent, row.agentId), row.title.orEmpty(), role))
                }
            }
        }
    }
    val actions = remember(messaging, graph, session, push, onOpenConversation, onCompose, onComposeWithPicture, onSettings, onSettingsRow, onOpenArtifacts, onOpenSpaces, onOpenSpace, onOpenSurface, onOpenArtifact, onOpenFeed, add, connect, switchAccount, onSignIn, onOpenPlugins, onOpenPipelines, voice, onOpenVaultItem, onOpenPerson, canCompose, canAskChief, providerSignIn, billing, onAskChief, newBotAsk, botActions, taskIcons, hasChief, hideSubtasksAvailable, receiptsAvailable, serverAvailable, clientToolsAvailable, locationAvailable, onOpenInbox, onOpenMessage, onOpenAutomations, onOpenWidgets, onOpenTeamPage, shareHold) {
        AgentHomeActions(
            onOpenConversation = onOpenConversation,
            onCompose = onCompose,
            onComposeWithPicture = onComposeWithPicture,
            onSettings = onSettings,
            onSettingsRow = onSettingsRow,
            onSwitchAccount = switchAccount,
            onAdd = { add?.scan() },
            onConnect = connect,
            onOpenArtifacts = onOpenArtifacts,
            // The catalog is the Artifacts page's, as its tab is on desktop.
            onOpenSpaces = onOpenSpaces,
            onOpenSpace = onOpenSpace,
            onOpenPlugins = onOpenPlugins,
            onOpenPipelines = onOpenPipelines,
            onOpenAutomations = onOpenAutomations,
            onOpenWidgets = onOpenWidgets,
            onOpenTeamPage = onOpenTeamPage,
            onOpenSurface = onOpenSurface,
            onOpenArtifact = onOpenArtifact,
            // Activity is the inbox where the server keeps one, else the Feed ([HomeLayoutBlocks]).
            onOpenFeed = onOpenFeed,
            onOpenInbox = onOpenInbox,
            // On the message where the server reads a window around one; else the conversation, as it always opened.
            onOpenMessage = { place: com.slopus.happy.agent.HappyLink.MessagePlace, messageId: String ->
                when {
                    session.client.conversationFeatures.value.messageWindow -> onOpenMessage(com.slopus.happy.agent.HappyLink.Message(place, messageId))
                    place is com.slopus.happy.agent.HappyLink.MessagePlace.Agent -> onOpenConversation(place.agentId)
                    else -> messaging?.onOpen?.invoke((place as com.slopus.happy.agent.HappyLink.MessagePlace.Channel).channelId)
                }
            },
            // Leaving a task changes the person's own list alone, so a viewer may too. What is archived is a computer's,
            // which gates nothing by the server's permissions; a task there says itself whether they may ([ArchiveTarget.task]).
            onArchive = { row -> row.archive?.let { if (it.leaves) session.leave(it.kind, it.id) else session.archive(it.kind, it.id) } },
            // A workspace too, after its confirm (desktop archives one from its sidebar row).
            onArchiveWorkspace = if (canCompose) { row -> row.archive?.let { session.archive(it.kind, it.id) } } else null,
            onSignIn = { graph.agentConnections.accounts.value.firstOrNull { it.id == id }?.server?.let(onSignIn) },
            onVoice = voice.takeIf { canCompose },
            onOpenVaultItem = onOpenVaultItem,
            canCompose = canCompose,
            canAskChief = canAskChief,
            projectsAvailable = !session.client.cloud,
            hideSubtasksAvailable = hideSubtasksAvailable,
            receiptsAvailable = receiptsAvailable,
            serverAvailable = serverAvailable,
            clientToolsAvailable = clientToolsAvailable,
            locationAvailable = locationAvailable,
            notificationsAvailable = push,
            providerAccountsAvailable = providerSignIn && !session.client.cloud,
            cloudSettingsAvailable = session.client.cloud,
            billingAvailable = billing,
            onOpenPerson = onOpenPerson.takeIf { session.client.cloud },
            messaging = messaging,
            onDiscardDraft = { taskId -> scope.launch { session.archive("task", taskId) } },
            onNewBot = onAskChief?.takeIf { canAskChief && hasChief }?.let { ask -> { ask(newBotAsk) } },
            holdActions = { row -> listOfNotNull(shareHold(row)) + botActions.actions(row) + taskIcons.actions(row) },
        )
    }
    val sharesAvailable by session.sharesAvailable.collectAsStateWithLifecycle()
    val shareLauncher = com.slopus.happy.ui.shares.rememberShareLauncher(session)
    val context = LocalContext.current
    // Home coming back reads what was shared again.
    androidx.lifecycle.compose.LifecycleResumeEffect(session, sharesAvailable) {
        if (sharesAvailable) session.shares.refresh()
        onPauseOrDispose {}
    }
    val sharedRows = remember(session, graph, id, sharesAvailable, entryEdits, onOpenSpace, onOpenConversation, shareLauncher, context) {
        SharedRowActions(
            onOpen = { row ->
                session.shares.seen(row.item)
                when (row.item) {
                    is com.slopus.happy.shares.ShareItem.Space -> onOpenSpace(row.item.id, false)
                    is com.slopus.happy.shares.ShareItem.Automaton -> row.agentId?.let(onOpenConversation)
                    // Revealed where it stands, open: a folder is no page.
                    is com.slopus.happy.shares.ShareItem.Folder -> session.sidebarLayout.openFolder(row.item.id)
                }
            },
            onShare = { row: AgentFeedRow.Shared -> shareLauncher.open(com.slopus.happy.ui.shares.ShareTarget(row.item, row.title, sharedTarget(row.item, row.agentId))) }.takeIf { sharesAvailable },
            link = { row -> sharedLink(graph, id, row.item, row.agentId) },
            onShareLink = { link -> com.slopus.happy.ui.shares.shareLinkSheet(context, link) },
            icon = { row -> entryEdits.icon(row.item) },
            onHeld = { row -> entryEdits.held(sharedKey(row.item)) },
            edit = { row -> entryEdits.actions(sharedKey(row.item)) },
        )
    }
    // Search finds the Spaces the phone holds and the automata the person sees, which home lists no row of.
    val shareState by session.shares.state.collectAsStateWithLifecycle()
    val searchExtras by rememberUpdatedState(searchExtras(feed, shareState, sharesAvailable))
    // A widget's card on home: its own buttons open their links; a tap elsewhere opens it on the Widgets page.
    val widgetHost = widgetHostOf(session)
    CompositionLocalProvider(LocalAgentPictures provides session.pictures, LocalSharedRowActions provides sharedRows, com.slopus.happy.ui.widgets.LocalWidgetHost provides widgetHost, LocalTeamPageOpener provides actions.onOpenTeamPage, LocalServerProjectActions provides projectActions) {
        AgentHomeScreen(
            name = agents.firstOrNull { it.id == id }?.name?.takeIf { it.isNotBlank() } ?: stringResource(R.string.account_kind_agent),
            feed = feed,
            status = status,
            accounts = rememberAccountMenu(graph),
            actions = actions,
            profileRequired = agents.firstOrNull { it.id == id }?.profileRequired == true,
            link = link,
            notice = notice ?: messagingNotice ?: syncNotice?.takeIf { it.failed }?.text,
            preview = { row -> ConversationPreview(session, row, settings.userMessageBubbleColor, graph.alwaysBubbles.enabled.collectAsStateWithLifecycle().value) },
            listState = listState,
            searchSources = remember(session) {
                { read ->
                    val extras = searchExtras
                    withContext(Dispatchers.IO) {
                        AgentSearchSources.read(session.catalog.value) { key ->
                            read[key] ?: if (key == TaskDirectory.RESOURCE) null else session.cachedResource(key)
                        }
                    }
                        .copy(spaces = extras.first, automata = extras.second, channels = searchChannels(session.messaging?.list?.value, session.catalog.value.userId, session.people.value))
                }
            },
            taskDirectory = session.taskDirectory.rows.collectAsStateWithLifecycle().value,
            searchGeneration = session.taskDirectory.generation.collectAsStateWithLifecycle().value,
            searchReads = remember(session) {
                {
                    withContext(Dispatchers.IO) {
                        launch {
                            if (session.client.cloud && session.catalog.first { it.loaded }.sidebarOnly) session.taskDirectory.open()
                        }
                        AgentSearchSources.reads(session::cachedResource) { path -> session.client.decode<JsonObject>("GET", path) }
                    }
                }
            },
            search = remember(session) { { query, scope -> session.search(query, scope) } },
            people = people,
            layout = layout,
            chatSync = chatSync,
            onSyncAll = { session.chatSync.start(asked = true) },
            info = syncNotice?.takeIf { !it.failed }?.text,
        )
    }
}

/** What search's Channels scope lists: every channel and DM in [list] that isn't archived, hidden ones too, with [people]'s names. */
internal fun searchChannels(list: com.slopus.happy.messaging.MessagingList?, me: String?, people: Map<String, TeamUser>): List<AgentSearchSources.Channel> =
    list?.channels.orEmpty().filter { it.channel.archivedAt == null }.map { joined ->
        AgentSearchSources.Channel(AgentFeed.channelRow(joined, me, people), joined.channel.topic, joined.channel.lastMessageAt ?: joined.channel.createdAt)
    }

/**
 * What search finds beyond the catalog ([AgentSearchSources.spaces], [AgentSearchSources.automata]):
 * the Spaces open in [feed] and those shared with the person, and the automata they see.
 */
internal fun searchExtras(
    feed: AgentFeed,
    shares: com.slopus.happy.shares.SharesStore.State,
    available: Boolean,
): Pair<List<SearchHit.Space>, List<SearchHit.Automaton>> {
    val spaces = LinkedHashMap<String, SearchHit.Space>()
    for (row in feed.rows) if (row is AgentFeedRow.OpenSpace) {
        spaces[row.id] = SearchHit.Space("space:${row.id}", 1, row.id, row.title, "html", publishedVersion = if (row.preview) null else 1, joined = true)
    }
    if (!available) return spaces.values.toList() to emptyList()
    for (entry in shares.entries) {
        val item = entry.item as? com.slopus.happy.shares.ShareItem.Space ?: continue
        if (item.id !in spaces) spaces[item.id] = SearchHit.Space(item.wire, 1, item.id, entry.title, "html", publishedVersion = 1, joined = true)
    }
    val automata = shares.automata.values.map { SearchHit.Automaton("automaton:${it.id}", 1, it.id, it.name, it.username, it.archived, it.agentId) }
    return spaces.values.filter { it.title.isNotBlank() } to automata
}

/** What a shared [item]'s link names: a Space, an automaton's conversation where its agent is known. */
internal fun sharedTarget(item: com.slopus.happy.shares.ShareItem, agentId: String?): com.slopus.happy.agent.HappyLink? = when (item) {
    is com.slopus.happy.shares.ShareItem.Space -> com.slopus.happy.agent.HappyLink.Space(item.id)
    is com.slopus.happy.shares.ShareItem.Automaton -> agentId?.let { com.slopus.happy.agent.HappyLink.Reference(com.slopus.happy.agent.HappyReferenceKind.Agent, it) }
    is com.slopus.happy.shares.ShareItem.Folder -> com.slopus.happy.agent.HappyLink.Folder(item.id)
}

/** What leaves the app for a shared [item] on connection [id]: a Space's link, an automaton's conversation's. */
internal fun sharedLink(graph: com.slopus.happy.AppGraph, id: String, item: com.slopus.happy.shares.ShareItem, agentId: String?): String? = when (item) {
    is com.slopus.happy.shares.ShareItem.Space -> shareLink(graph, id, com.slopus.happy.agent.HappyLink.Space(item.id))
    is com.slopus.happy.shares.ShareItem.Automaton -> agentId?.let { shareLink(graph, id, com.slopus.happy.agent.HappyLink.Reference(com.slopus.happy.agent.HappyReferenceKind.Agent, it)) }
    is com.slopus.happy.shares.ShareItem.Folder -> shareLink(graph, id, com.slopus.happy.agent.HappyLink.Folder(item.id))
}

/**
 * A held row's conversation for its preview card: the kept history at
 * once, then the computer's, read only. Never shown as visible, so it
 * marks nothing read (iOS: "A preview is only looked at").
 */
@Composable
private fun ConversationPreview(session: AgentSession, row: AgentFeedRow.Conversation, bubbleColor: String?, bubbles: Boolean) {
    val colors = HappyTheme.colors
    val typesetter = Typesetter.of(LocalContext.current)
    typesetter.reportPalette(ProsePalette.of(colors))
    typesetter.bubbles = bubbles
    typesetter.faced = row.happy
    val face = remember(row.happy, row.icon) { if (row.happy) chiefFace(row.icon) else null }
    // The agent's one conversation, the one its screen or a call may hold too: never shown, so never marked read from here.
    val conversation = remember(session, row.agentId) {
        PreviewHold(session.conversations.hold(row.agentId) { session.makeConversation(row.agentId, typesetter) })
    }.hold.conversation
    val state by conversation.state.collectAsStateWithLifecycle()
    val actions = remember(conversation, bubbles) { ConversationRowActions(legacy = MessageCallbacks(), onRetryFailure = {}, loadMedia = conversation::media, wallpaper = bubbles) }
    CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalAgentFace provides face.takeIf { bubbles }, com.slopus.happy.ui.stickers.LocalStickerArt provides session.stickerArt) {
        ChatPreviewTranscript(row.shownTitle(), state, if (bubbles) com.slopus.happy.ui.chat.ownPeerBubble(colors) else userMessageBubblePalette(bubbleColor, colors), actions, bubbles)
    }
}

/**
 * The preview's hold, taken as it composes and let go however that ends:
 * forgotten when the preview goes, or abandoned by a composition that never
 * applied, so it never outlives the preview.
 */
internal class PreviewHold(val hold: HeldConversations.Hold) : RememberObserver {
    override fun onRemembered() {}
    override fun onForgotten() = hold.release()
    override fun onAbandoned() = hold.release()
}

/**
 * Home's list for connection [id], rebuilt where it last was ([AgentHomePlaces]) and recording where it goes.
 * Rows that moved meanwhile (a relaunch, new activity) are checked by key once laid out: the row is put back
 * where it was if it is on screen, else the list opens at its top.
 */
@Composable
internal fun rememberAgentHomeListState(graph: AppGraph, id: String): LazyListState {
    val places = graph.agentHomePlaces
    val saved = remember(id) { places[id] }
    val state = remember(id) { LazyListState(saved?.index ?: 0, saved?.offset ?: 0) }
    LaunchedEffect(state, id) {
        if (saved?.key != null) {
            val shown = snapshotFlow { state.layoutInfo.visibleItemsInfo }.first { it.isNotEmpty() }
            if (shown.firstOrNull { it.index == state.firstVisibleItemIndex }?.key != saved.key) {
                val moved = shown.firstOrNull { it.key == saved.key }
                state.requestScrollToItem(moved?.index ?: 0, if (moved != null) saved.offset else 0)
            }
        }
        try {
            snapshotFlow { state.place() }.distinctUntilChanged().collect { places.showing(id, it) }
        } finally {
            places.left(id, state.place())
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { places.left(id, state.place(), showing = true) }
    return state
}

/** Where the list is; at its very top no key, so a notice that came meanwhile shows above the rows. */
private fun LazyListState.place() = AgentHomePlaces.Place(
    firstVisibleItemIndex,
    firstVisibleItemScrollOffset,
    if (firstVisibleItemIndex == 0 && firstVisibleItemScrollOffset == 0) null
    else layoutInfo.visibleItemsInfo.firstOrNull { it.index == firstVisibleItemIndex }?.key as? String,
)

/**
 * Debug builds only, for screenshots and test runs: an intent's
 * `happy.call.fixture` draws the call's bar in one state from a script (no
 * microphone, provider or grant), `happy.call.tap` presses the voice button
 * once, for real. `happy.call.intro` (`due`, `seen`), `happy.call.used`
 * and `happy.call.offer` (a price) set voice's sheets up
 * ([CallController.applyTestEnvironment]); `happy.call.steps` then presses
 * what a person would, one step every 3 s: `tap` the voice button,
 * `session` or `close` on voice's sheet. Each step logs what is up
 * (`call-steps`).
 */
@Composable
private fun CallLaunchHooks(graph: AppGraph, voice: () -> Unit) {
    // The context is LocalizedContent's wrapper of the activity.
    val intent = LocalContext.current.activity()?.intent ?: return
    LaunchedEffect(intent) {
        val delayMillis = intent.getLongExtra("happy.call.delay", 0L)
        val fixture = intent.getStringExtra("happy.call.fixture")
        val tap = intent.getBooleanExtra("happy.call.tap", false)
        val steps = intent.getStringExtra("happy.call.steps")?.split(",")
        graph.calls.applyTestEnvironment(intent.getStringExtra("happy.call.intro"), intent.getBooleanExtra("happy.call.used", false), intent.getStringExtra("happy.call.offer"))
        for (extra in listOf("happy.call.fixture", "happy.call.tap", "happy.call.steps", "happy.call.intro", "happy.call.used", "happy.call.offer")) intent.removeExtra(extra)
        if (fixture == null && !tap && steps == null) return@LaunchedEffect
        kotlinx.coroutines.delay(delayMillis)
        if (fixture != null) CallFixtures.show(graph.calls, fixture)
        if (tap) voice()
        for (step in steps.orEmpty()) {
            kotlinx.coroutines.delay(3_000)
            when (step) {
                "tap" -> voice()
                "session" -> graph.offers.start()
                "close" -> graph.offers.dismiss()
            }
            kotlinx.coroutines.delay(1_000)
            android.util.Log.i("call-steps", "$step -> ${graph.calls.testSummary}")
        }
        if (steps != null) android.util.Log.i("call-steps", "done")
    }
}
