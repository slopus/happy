package com.slopus.happy.ui.connection

import com.slopus.happy.ui.spaces.openSpace
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.slopus.happy.ui.spaces.guardRemovedSpace
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.collectAsState
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.rememberHomeAccountSwitch
import com.slopus.happy.ui.home.rememberAccountMenu
import com.slopus.happy.ui.tablet.MainPanel
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.homePage
import com.slopus.happy.ui.components.Avatar
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Octicon
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuDropdown
import com.slopus.happy.ui.home.rememberConnectAction
import com.slopus.happy.ui.tablet.MainPanelKey
import com.slopus.happy.ui.theme.HappyTheme

object AgentDrawerTags {
    const val SHEET = "agentDrawer"
    const val HEADER = "agentDrawer.header"
    const val SETTINGS = "agentDrawer.settings"
    const val FEEDBACK = "agentDrawer.feedback"
    /** Onboarding's drawer: Logout in Settings' place. */
    const val LOGOUT = "agentDrawer.logout"
    /** Onboarding's drawer: what will be here once it is done. */
    const val EMPTY = "agentDrawer.empty"
    fun item(key: String) = "agentDrawer.item.$key"
}

/**
 * What an agent connection's drawer lists (Steve, every phone): Home, then home's places
 * in a fixed order (Activity, Artifacts, Automations, Plugins, Pipelines, Quests, Handbook, Memory, Files, each where
 * the connection has it), then shortcuts to the opened Spaces. Each is keyed as the
 * stack names its root ([MainPanelKey]); Home is [HOME].
 */
@Immutable
data class AgentDrawerItems(val places: List<AgentFeedRow>) {
    companion object {
        const val HOME = "home"

        private val order = listOf(MainPanelKey.INBOX, MainPanelKey.FEED, MainPanelKey.ARTIFACTS, MainPanelKey.AUTOMATIONS, MainPanelKey.WIDGETS, MainPanelKey.PLUGINS, MainPanelKey.PIPELINES, MainPanelKey.QUESTS, MainPanelKey.HANDBOOK, MainPanelKey.MEMORY, MainPanelKey.FILES)

        fun of(feed: AgentFeed): AgentDrawerItems {
            val places = feed.places()
            val shortcuts = feed.rows.filterIsInstance<AgentFeedRow.OpenSpace>()
            return AgentDrawerItems(places.filter { it.homePage }.sortedBy { order.indexOf(it.panelKey()) } + shortcuts)
        }

        /**
         * The item for the stack's root [root] ([MainPanelKey.of], null with
         * home alone): its own, or Home for anything opened from home (a
         * conversation, a new chat, an artifact).
         */
        fun selected(root: String?, feed: AgentFeed): String {
            if (root == null) return HOME
            val items = of(feed)
            if (items.places.any { it.panelKey() == root }) return root
            return if (root == MainPanelKey.SETTINGS) root else HOME
        }
    }
}

/** The rows of home's places card, in order. */
private fun AgentFeed.places(): List<AgentFeedRow> {
    val start = rows.indexOfFirst { it is AgentFeedRow.Section && it.section == AgentFeedSection.Places }
    if (start < 0) return emptyList()
    return rows.drop(start + 1).takeWhile { it !is AgentFeedRow.Section }
}

/**
 * Home on a phone with the drawer: the bots, the tasks and the projects
 * (their conversations, worktrees and theirs, as the tablet's sidebar and
 * desktop's draw them; none while desktop hides projects). Home's places
 * are the drawer's.
 */
fun AgentFeed.withoutPlaces(): AgentFeed {
    val out = ArrayList<AgentFeedRow>(rows.size)
    var section: AgentFeedSection? = null
    for (row in rows) {
        if (row is AgentFeedRow.Section) section = row.section
        if (section == AgentFeedSection.Places || section == AgentFeedSection.Spaces) continue
        out += row
    }
    // A heading with nothing under it goes, but for one whose + makes the first (Channels, Direct messages, Bots).
    val kept = out.filterIndexed { i, row -> row !is AgentFeedRow.Section || row.section.actionable || out.getOrNull(i + 1).let { it != null && it !is AgentFeedRow.Section } }
    return copy(rows = kept)
}

/**
 * An agent connection's navigation drawer on a phone (Steve; iOS has the
 * same): a header with the open account's picture and name, which opens
 * the account menu ([AccountMenuDropdown]: switch, Add, Happy Cloud); Home
 * and the places ([AgentDrawerItems]), the [selected] one lit, Activity
 * with its unread count; then, at the foot, Send feedback ([onFeedback])
 * over Settings. Home's bar has no
 * account button or Settings then: they are here. Over a Happy Cloud
 * server's onboarding ([onLogout], Kirill) it has the header, a line
 * saying what will be here once onboarding is done (15/20 secondary, at
 * the header picture's start, centred in the room between header and
 * foot) and Logout in Settings' place: the server is not set up yet.
 */
@Composable
fun AgentDrawer(
    name: String,
    accounts: AccountMenu,
    items: AgentDrawerItems,
    selected: String,
    onSwitchAccount: (String) -> Unit,
    onConnect: () -> Unit,
    onHome: () -> Unit,
    onPlace: (AgentFeedRow) -> Unit,
    onSettings: () -> Unit,
    /** Onboarding's: Logout in Settings' place, and no Home or places. */
    onLogout: (() -> Unit)? = null,
    /** Send feedback, right above Settings, or above Logout over onboarding; null where there is no sheet for it. */
    onFeedback: (() -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    ModalDrawerSheet(
        modifier = Modifier.width(AgentDrawerSpec.width).testTag(AgentDrawerTags.SHEET),
        drawerContainerColor = colors.surface,
        drawerContentColor = colors.text,
    ) {
        Column(Modifier.fillMaxHeight()) {
            AgentDrawerHeader(name, accounts, onSwitchAccount, onConnect)
            val scroll = rememberScrollState()
            val spaces = com.slopus.happy.ui.spaces.LocalOpenedSpaces.current
            androidx.compose.runtime.LaunchedEffect(scroll.isScrollInProgress) {
                if (scroll.isScrollInProgress) spaces?.revealed = null
            }
            if (onLogout != null) {
                // Over onboarding: what will be here, said at the header's start and in the room's middle.
                Box(
                    Modifier.weight(1f).fillMaxWidth().padding(horizontal = AgentDrawerSpec.inset + 12.dp).testTag(AgentDrawerTags.EMPTY),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(stringResource(R.string.onboarding_drawer_empty), style = AgentDrawerSpec.empty, color = colors.textSecondary)
                }
            } else Column(Modifier.weight(1f).guardRemovedSpace(spaces).verticalScroll(scroll).padding(horizontal = AgentDrawerSpec.inset)) {
                DrawerItem(stringResource(R.string.common_home), { TileMark(Ionicon.HomeOutline, RowTile.Gray) }, selected == AgentDrawerItems.HOME, AgentDrawerItems.HOME, onHome)
                for (row in items.places) {
                    if (row is AgentFeedRow.OpenSpace) continue
                    val key = row.panelKey() ?: continue
                    DrawerItem(placeName(row), { PlaceMark(row) }, selected == key, key, { onPlace(row) }, count = ((row as? AgentFeedRow.Feed)?.unread ?: (row as? AgentFeedRow.Inbox)?.unread)?.takeIf { it > 0 })
                }
                val shortcuts = items.places.filterIsInstance<AgentFeedRow.OpenSpace>()
                if (shortcuts.isNotEmpty()) {
                    HomeSectionTitle(AgentFeedSection.Spaces, adds = null, modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).padding(top = AgentHomeSpec.cardGap))
                }
                for (row in shortcuts) androidx.compose.runtime.key(row.id) {
                    val key = MainPanelKey.space(row.id)
                    com.slopus.happy.ui.spaces.SpaceShortcut(row, { onPlace(row) }) { modifier, tap ->
                        DrawerItem(row.title, { PlaceMark(row) }, selected == key, key, tap, modifier = modifier)
                    }
                }
            }
            HorizontalDivider(color = colors.divider)
            Column(Modifier.padding(horizontal = AgentDrawerSpec.inset, vertical = 8.dp)) {
                if (onFeedback != null) {
                    DrawerItem(stringResource(R.string.feedback_title), { TileMark(Octicon.Megaphone, RowTile.Green) }, false, AgentDrawerTags.FEEDBACK, onFeedback, tag = AgentDrawerTags.FEEDBACK)
                }
                if (onLogout != null) {
                    DrawerItem(stringResource(R.string.common_logout), { TileMark(Ionicon.LogOutOutline, RowTile.Red) }, false, AgentDrawerTags.LOGOUT, onLogout, tag = AgentDrawerTags.LOGOUT)
                } else {
                    DrawerItem(stringResource(R.string.settings_title), { TileMark(Ionicon.SettingsOutline, RowTile.Teal) }, selected == MainPanelKey.SETTINGS, MainPanelKey.SETTINGS, onSettings, tag = AgentDrawerTags.SETTINGS)
                }
            }
        }
    }
}

object AgentDrawerSpec {
    /** Material's modal drawer, at most 360 and 56 short of a narrow window. */
    val width = 320.dp
    val inset = 12.dp
    val headerAvatar = 40.dp
    /** Material's drawer item, 56 high; the header's switcher is one too. */
    val itemHeight = 56.dp
    /** Fully round at any height (Material's active indicator), never a card's 26 on a 56 pill. */
    val itemShape = CircleShape
    /** Onboarding's drawer's words, left-aligned with the header's picture and centred in the room. */
    val empty = com.slopus.happy.ui.theme.happyTextStyle(fontSize = 15, lineHeight = 20)
}

@Composable
private fun AgentDrawerHeader(name: String, accounts: AccountMenu, onSwitch: (String) -> Unit, onConnect: () -> Unit) {
    val colors = HappyTheme.colors
    var open by remember { mutableStateOf(false) }
    val active = accounts.active
    val label = stringResource(R.string.account_menu_title)
    Box(Modifier.padding(horizontal = AgentDrawerSpec.inset, vertical = 12.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = AgentDrawerSpec.itemHeight)
                // Pressed, it lights as the items' pill does, not a square box.
                .clip(AgentDrawerSpec.itemShape)
                .clickable(role = Role.Button, onClickLabel = label) { open = true }
                .semantics { contentDescription = "$label, $name" }
                .padding(horizontal = 12.dp)
                .testTag(AgentDrawerTags.HEADER),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (active != null) {
                Avatar(active.seed, AgentDrawerSpec.headerAvatar, imageUri = active.imageUrl, thumbhash = active.thumbhash, face = active.face, faceDark = active.faceDark, animated = active.liveSeed != null)
            } else {
                Icon(Ionicon.PersonCircleOutline, AgentDrawerSpec.headerAvatar, colors.text)
            }
            Text(
                name,
                style = AgentHomeSpec.barTitle,
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 12.dp).weight(1f),
            )
            Icon(Ionicon.ChevronDown, 18.dp, colors.textSecondary)
        }
        AccountMenuDropdown(accounts, open, { open = false }, onSwitch, onConnect)
    }
}

@Composable
private fun DrawerItem(
    label: String,
    mark: @Composable () -> Unit,
    selected: Boolean,
    key: String,
    onClick: () -> Unit,
    count: Int? = null,
    tag: String = AgentDrawerTags.item(key),
    modifier: Modifier = Modifier,
) {
    val colors = HappyTheme.colors
    NavigationDrawerItem(
        label = { Text(label, style = AgentHomeSpec.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        icon = mark,
        badge = count?.let { { Text(it.toString(), style = AgentHomeSpec.title, color = colors.textSecondary) } },
        selected = selected,
        onClick = onClick,
        shape = AgentDrawerSpec.itemShape,
        colors = NavigationDrawerItemDefaults.colors(selectedContainerColor = colors.surfaceSelected, unselectedContainerColor = colors.surface),
        modifier = modifier.testTag(tag),
    )
}

/** A place's name as home's row has it. */
@Composable
private fun placeName(row: AgentFeedRow): String = when (row) {
    AgentFeedRow.Artifacts -> stringResource(R.string.artifacts_title)
    AgentFeedRow.Plugins -> stringResource(R.string.plugins_title)
    AgentFeedRow.Pipelines -> stringResource(R.string.pipelines_title)
    AgentFeedRow.Automations -> stringResource(R.string.automations_title)
    AgentFeedRow.Widgets -> stringResource(R.string.widgets_title)
    AgentFeedRow.Quests, AgentFeedRow.Handbook, AgentFeedRow.Memory, AgentFeedRow.Files -> teamPageTitle(row)
    is AgentFeedRow.Feed -> stringResource(R.string.feed_title)
    is AgentFeedRow.Inbox -> stringResource(R.string.tabs_inbox)
    else -> ""
}

/**
 * [AgentDrawer] for the open agent connection [id] over [nav]: its feed's
 * places, the item for the stack's root lit, and each pick the stack's new
 * root through [panel]'s drawer opener ([route] says where a place
 * goes), the drawer closing as it opens.
 */
@Composable
fun AgentDrawerHost(
    graph: AppGraph,
    id: String,
    nav: NavHostController,
    panel: MainPanel,
    close: () -> Unit,
    route: (AgentFeedRow) -> Any?,
    onSettings: () -> Unit,
) {
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    // A server signed out (no session) or holding its member out offers no places: Home, the accounts and Settings still.
    val connection = agents.firstOrNull { it.id == id }
    val ended = connection?.sessionEnded == true
    // Asked again once signed in again: a session ended has none.
    val session = remember(id, ended) { graph.agentSessions.session(id) }
    val open = connection != null && !ended && connection.access == com.slopus.happy.connection.ServerAccess.Active
    val live = session?.feed?.collectAsStateWithLifecycle()?.value
    val feed = com.slopus.happy.ui.spaces.withOpenedSpaces(live?.takeIf { open } ?: AgentFeed.Empty, id)
    val stack by nav.backStackEntries.collectAsState()
    val root = MainPanel.selected(stack.filter { it.destination !is NavGraph })
    val items = remember(feed) { AgentDrawerItems.of(feed) }
    val connect = rememberConnectAction()
    val switchAccount = rememberHomeAccountSwitch(graph)
    // Over the server's onboarding: nothing of the server yet, only Logout (Settings' own confirm and removal).
    val onboarding = stack.lastOrNull { it.destination !is NavGraph }?.destination?.hasRoute<com.slopus.happy.ui.gates.CloudOnboardingRoute>() == true
    var loggingOut by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    if (loggingOut) {
        com.slopus.happy.ui.settings.RemoveConfirm(
            agent = true,
            name = connection?.name,
            onConfirm = {
                loggingOut = false
                close()
                scope.launch { removeAgentConnection(graph, id) }
            },
            onDismiss = { loggingOut = false },
        )
    }
    AgentDrawer(
        name = connection?.name?.takeIf { it.isNotBlank() } ?: stringResource(R.string.account_kind_agent),
        accounts = rememberAccountMenu(graph),
        items = items,
        selected = remember(root, feed) { AgentDrawerItems.selected(root, feed) },
        onSwitchAccount = { close(); switchAccount(it) },
        onConnect = { close(); connect() },
        onHome = { close(); panel.showHome() },
        onPlace = { row ->
            close()
            // A full-screen Space keeps the exact surface under it for Back.
            if (row is AgentFeedRow.OpenSpace) nav.openSpace(com.slopus.happy.ui.spaces.SpaceRoute(id, row.id, row.preview))
            else panel.drawerOpener.open(row.panelKey()) { route(row)?.let { nav.navigate(it) } }
        },
        onSettings = { close(); panel.drawerOpener.open(MainPanelKey.SETTINGS, onSettings) },
        onLogout = { loggingOut = true }.takeIf { onboarding },
        onFeedback = drawerFeedback(close),
    )
}

/**
 * [AgentDrawer] for an open Happy account over [nav], as an agent
 * connection's drawer is on a phone: the account's switcher, Home and
 * Settings at the foot, the item for the stack's root lit. It has no
 * places, so it lists none.
 */
@Composable
fun HappyDrawerHost(
    graph: AppGraph,
    nav: NavHostController,
    panel: MainPanel,
    close: () -> Unit,
    onSettings: () -> Unit,
) {
    val stack by nav.backStackEntries.collectAsState()
    val root = MainPanel.selected(stack.filter { it.destination !is NavGraph })
    val accounts = rememberAccountMenu(graph)
    val connect = rememberConnectAction()
    val switchAccount = rememberHomeAccountSwitch(graph)
    AgentDrawer(
        // Named as its kind until it has a name of its own, as home's bar names it.
        name = accounts.active?.name ?: stringResource(R.string.account_kind_cli),
        accounts = accounts,
        items = AgentDrawerItems(emptyList()),
        selected = if (root == MainPanelKey.SETTINGS) MainPanelKey.SETTINGS else AgentDrawerItems.HOME,
        onSwitchAccount = { close(); switchAccount(it) },
        onConnect = { close(); connect() },
        onHome = { close(); panel.showHome() },
        onPlace = {},
        onSettings = { close(); panel.drawerOpener.open(MainPanelKey.SETTINGS, onSettings) },
        onFeedback = drawerFeedback(close),
    )
}

/** Opens the feedback sheet over the page the drawer covers, [close]d first; null where there is no sheet. */
@Composable
private fun drawerFeedback(close: () -> Unit): (() -> Unit)? = com.slopus.happy.ui.feedback.LocalFeedback.current?.let { feedback -> { close(); feedback.open() } }
