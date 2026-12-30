package com.slopus.happy.ui.tablet

import com.slopus.happy.ui.call.voiceTouch
import com.slopus.happy.ui.call.rememberVoiceTouchSource
import com.slopus.happy.call.CallControl
import androidx.compose.ui.graphics.Shape
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Offset
import androidx.compose.material3.ripple
import androidx.compose.foundation.indication
import com.slopus.happy.ui.backStackEntries

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.R
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.artifacts.AgentArtifactsRoute
import com.slopus.happy.ui.feed.AgentFeedRoute
import com.slopus.happy.ui.chat.COMPOSE_STARTED
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.chat.shownSessionId
import com.slopus.happy.ui.chat.isComposeChatId
import com.slopus.happy.ui.components.MaterialSymbols
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.surfaces.SurfaceRoute
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.home.NewSessionRoute
import com.slopus.happy.ui.machine.MachineRoute
import com.slopus.happy.ui.onboarding.TroubleshootRoute
import com.slopus.happy.ui.session.SessionInfoRoute
import com.slopus.happy.ui.settings.ChangelogRoute
import com.slopus.happy.ui.theme.HappyTheme

object MainPanelTags {
    const val PLACEHOLDER = "mainPanel.placeholder"
    const val TOGGLE = "mainPanel.sidebarToggle"
    const val DRAWER = "mainPanel.drawerButton"
}

/**
 * Where a home sends what it opens ([HomeRoute]'s page and the sidebar
 * each have their own): [open] runs [navigate], the push a phone makes;
 * [key] names what it opens ([MainPanelKey]), null for something new
 * every time, like compose.
 */
fun interface MainPanelOpener {
    fun open(key: String?, navigate: () -> Unit)

    companion object {
        /** The phone's: every open is a push. */
        val Push = MainPanelOpener { _, navigate -> navigate() }
    }
}

/**
 * The main panel beside the tablet's sidebar (happy-ios docs/IPAD.md): the
 * navigation stack over [HomeRoute], whose page is then the empty panel's
 * owl ([MainPanelPlaceholder]). Its root is the first screen over home.
 *
 * The sidebar never pushes ([opener], iOS `ShellViewController.showInMain`):
 * what it opens becomes the panel's new root, at once, with no slide
 * (`setViewControllers(animated: false)`); opening what the root already
 * is goes back to that root instead of opening a second copy. The panel's
 * own screens push and pop as on a phone. A root the sidebar opened is
 * marked on its entry ([SIDEBAR_ROOT], kept with its saved state), and so
 * is a screen that takes its place (a chat's compose replacing it): that
 * root's back is the sidebar's toggle. Anything else over the empty panel
 * (Add's restore, a link) keeps its back to the owl, as on iOS, where it is
 * pushed over the placeholder.
 */
@Stable
class MainPanel internal constructor(internal val nav: NavHostController) {
    /** The shell shows: a sidebar is beside this panel, shown or hidden. */
    var split by mutableStateOf(false)
        internal set
    var sidebarHidden by mutableStateOf(false)
        internal set

    /** How wide the sidebar is to be beside this panel, before [pair] has its say; null where there is none, or the person hid it. */
    internal var home by mutableStateOf<androidx.compose.ui.unit.Dp?>(null)

    /** The conversation of the content on screen: open, the two of them may need the sidebar's room ([com.slopus.happy.ui.layout.PanelRules.home]). */
    internal var pair by mutableStateOf<com.slopus.happy.ui.content.ContentSidebar?>(null)
    internal var onToggleSidebar: () -> Unit = {}

    /** The last open's change of top page, which [NavMotion] makes at once. */
    private var cut: Pair<String, String>? = null

    /** The root at the last change, and whether the sidebar opened it. */
    private var lastRoot: Pair<String, Boolean>? = null

    /** The entries marked [SIDEBAR_ROOT] while composed, so a page sees its mark change. */
    private var marked by mutableStateOf(emptySet<String>())

    private fun mark(entry: NavBackStackEntry) {
        entry.savedStateHandle[SIDEBAR_ROOT] = true
        if (entry.id !in marked) marked = marked + entry.id
    }

    /** Whether the sidebar opened [entry] as the root (or it took such a root's place). */
    internal fun opened(entry: NavBackStackEntry): Boolean = entry.id in marked || entry.opened

    /** The entries whose page takes every sideways drag ([HoldsSidewaysDrags]). */
    private var holding by mutableStateOf(emptySet<String>())

    /** Whether [entry]'s page takes every sideways drag, so the shell's swipe back leaves it alone. */
    internal fun holdsDrags(entry: NavBackStackEntry): Boolean = entry.id in holding

    internal fun holdDrags(id: String, holds: Boolean) {
        holding = if (holds) holding + id else holding - id
    }

    init {
        nav.addOnDestinationChangedListener { _, _, _ ->
            // The stack's flow follows only after this: what a navigation put right over home is read from the controller.
            val top = nav.currentBackStackEntry
            val root = when {
                top?.destination?.hasRoute<HomeRoute>() == true -> null
                nav.previousBackStackEntry?.destination?.hasRoute<HomeRoute>() == true -> top
                else -> root(nav.screens())
            }
            val last = lastRoot
            // A sidebar root replaced in place hands its place on; one closed leaves home alone first.
            if (root != null && last != null && last.second && root.id != last.first) mark(root)
            lastRoot = root?.let { it.id to it.opened }
        }
    }

    fun toggleSidebar() = onToggleSidebar()

    /**
     * The phone's drawer is beside this stack ([com.slopus.happy.ui.connection.AgentDrawer], an
     * agent connection's): what it opens becomes the stack's new root over
     * home ([drawerOpener]), whose back is the drawer's button.
     */
    var drawer by mutableStateOf(false)
        internal set
    internal var onOpenDrawer: () -> Unit = {}

    fun openDrawer() = onOpenDrawer()

    internal var onCloseDrawer: () -> Unit = {}

    /** Shuts the phone's drawer if it is open. */
    internal fun closeDrawer() = onCloseDrawer()

    /** The sidebar's [MainPanelOpener]. Off the split it is a push. */
    val opener = MainPanelOpener { key, navigate ->
        if (!split) return@MainPanelOpener navigate()
        showRoot(key, navigate)
    }

    /** The drawer's [MainPanelOpener]: as the sidebar's, the stack's new root over home, at once. */
    val drawerOpener = MainPanelOpener { key, navigate -> showRoot(key, navigate) }

    /** Home alone, as the drawer's Home opens it: everything over it goes, at once. */
    fun showHome() {
        val from = nav.currentBackStackEntry?.id
        nav.popBackStack<HomeRoute>(inclusive = false)
        val to = nav.currentBackStackEntry?.id
        if (from != null && to != null && from != to) cut = from to to
    }

    private fun showRoot(key: String?, navigate: () -> Unit) {
        val top = nav.currentBackStackEntry
        if (top != null && top.destination.hasRoute<com.slopus.happy.ui.spaces.SpaceRoute>() && MainPanelKey.of(top) == key) return
        val from = top?.id
        val root = root(nav.screens())
        if (key != null && root != null && MainPanelKey.of(root) == key) {
            while (nav.currentBackStackEntry?.id != root.id) if (!nav.popBackStack()) break
        } else {
            nav.popBackStack<HomeRoute>(inclusive = false)
            navigate()
        }
        root(nav.screens())?.let { opened ->
            mark(opened)
            lastRoot = opened.id to true
        }
        val to = nav.currentBackStackEntry?.id
        if (from != null && to != null && from != to) cut = from to to
    }

    /** Whether the page change from [from] to [to] is an open's, which shows at once. */
    internal fun cuts(from: NavBackStackEntry, to: NavBackStackEntry): Boolean = cut == (from.id to to.id)

    companion object {
        /** Saved on a main panel root's entry: the sidebar opened it. */
        const val SIDEBAR_ROOT = "mainPanel.sidebarRoot"

        /** An open Space has a row of its own, including when pushed from chat or Artifacts. */
        fun selected(stack: List<NavBackStackEntry>): String? {
            val space = stack.lastOrNull()?.takeIf { it.destination.hasRoute<com.slopus.happy.ui.spaces.SpaceRoute>() }
            return (space ?: root(stack))?.let(MainPanelKey::of)
        }

        /** The panel's root in [stack]: the first screen over home, if any. */
        fun root(stack: List<NavBackStackEntry>): NavBackStackEntry? {
            val home = stack.indexOfFirst { it.destination.hasRoute<HomeRoute>() }
            return if (home < 0) null else stack.getOrNull(home + 1)
        }
    }
}

private fun NavHostController.screens() = backStackEntries.value.filter { it.destination !is NavGraph }

private val NavBackStackEntry.opened: Boolean get() = savedStateHandle.get<Boolean>(MainPanel.SIDEBAR_ROOT) == true

/** The shell's main panel; provided around the navigation stack by [TabletShell], also on a phone. */
val LocalMainPanel = compositionLocalOf<MainPanel?> { null }

/**
 * The page this is composed in takes every sideways drag itself: a web
 * page, whose map, carousel or sheet pans under the finger. The shell's
 * swipe back from inside ([swipeBack]) leaves it alone, as Safari's page
 * does; toolbar back and the system's edge back still go back.
 */
@Composable
fun HoldsSidewaysDrags() {
    val panel = LocalMainPanel.current ?: return
    val entry = LocalViewModelStoreOwner.current as? NavBackStackEntry ?: return
    DisposableEffect(panel, entry.id) {
        panel.holdDrags(entry.id, true)
        onDispose { panel.holdDrags(entry.id, false) }
    }
}

/**
 * What a main panel's root is, so the sidebar can say "this is open"
 * (iOS `MainPanelKey`: the route, the agent, the Surface): the row it
 * selects, and the open that goes back to the root instead of opening it
 * again. Null for what has no row, which is always opened afresh.
 */
object MainPanelKey {
    const val SETTINGS = "settings"
    const val ARTIFACTS = "artifacts"
    const val PLUGINS = "plugins"
    const val PIPELINES = "pipelines"
    const val AUTOMATIONS = "automations"
    const val WIDGETS = "widgets"
    const val QUESTS = "quests"
    const val HANDBOOK = "handbook"
    const val MEMORY = "memory"
    const val FILES = "files"
    const val FEED = "feed"
    const val INBOX = "inbox"
    const val NEW_SESSION = "newSession"
    const val CHANGELOG = "changelog"
    const val TROUBLESHOOT = "troubleshoot"
    fun session(id: String) = "session:$id"
    fun conversation(agentId: String) = "conversation:$agentId"
    fun space(id: String) = "space:$id"
    fun surface(id: String) = "surface:$id"
    fun vault(id: String) = "vault:$id"
    fun channel(id: String) = "channel:$id"
    fun machine(id: String) = "machine:$id"
    fun info(id: String) = "info:$id"

    /** The session [key] is of, if it is one's chat. */
    fun sessionId(key: String?): String? = key?.takeIf { it.startsWith("session:") }?.removePrefix("session:")

    fun of(entry: NavBackStackEntry): String? {
        val destination = entry.destination
        return when {
            // A compose chat is the session its first send started, and nothing before; a tab picked in place, that tab.
            destination.hasRoute<SessionRoute>() -> entry.shownSessionId()
                .let { if (isComposeChatId(it)) entry.savedStateHandle.get<String>(COMPOSE_STARTED) else it }
                ?.let(::session)
            destination.hasRoute<ConversationRoute>() -> entry.toRoute<ConversationRoute>().agentId?.let(::conversation)
            destination.hasRoute<com.slopus.happy.ui.vaults.VaultRoute>() -> vault(entry.toRoute<com.slopus.happy.ui.vaults.VaultRoute>().vaultId)
            destination.hasRoute<SurfaceRoute>() -> surface(entry.toRoute<SurfaceRoute>().surfaceId)
            destination.hasRoute<AgentArtifactsRoute>() -> ARTIFACTS
            destination.hasRoute<com.slopus.happy.ui.spaces.SpaceRoute>() -> space(entry.toRoute<com.slopus.happy.ui.spaces.SpaceRoute>().id)
            destination.hasRoute<com.slopus.happy.ui.plugins.PluginsRoute>() -> PLUGINS
            destination.hasRoute<com.slopus.happy.ui.pipelines.PipelinesRoute>() -> PIPELINES
            destination.hasRoute<com.slopus.happy.ui.automations.AutomationsRoute>() -> AUTOMATIONS
            destination.hasRoute<com.slopus.happy.ui.widgets.WidgetsRoute>() -> WIDGETS
            destination.hasRoute<com.slopus.happy.ui.quests.QuestsRoute>() -> QUESTS
            destination.hasRoute<com.slopus.happy.ui.knowledge.HandbookRoute>() -> HANDBOOK
            destination.hasRoute<com.slopus.happy.ui.knowledge.MemoryRoute>() -> MEMORY
            destination.hasRoute<com.slopus.happy.ui.vaults.FilesRoute>() -> FILES
            destination.hasRoute<AgentFeedRoute>() -> FEED
            destination.hasRoute<com.slopus.happy.ui.inbox.InboxRoute>() -> INBOX
            destination.hasRoute<com.slopus.happy.ui.messaging.ChannelRoute>() -> channel(entry.toRoute<com.slopus.happy.ui.messaging.ChannelRoute>().channelId)
            destination.hasRoute<SettingsRoute>() -> SETTINGS
            destination.hasRoute<MachineRoute>() -> machine(entry.toRoute<MachineRoute>().id)
            destination.hasRoute<SessionInfoRoute>() -> info(entry.toRoute<SessionInfoRoute>().id)
            destination.hasRoute<NewSessionRoute>() -> NEW_SESSION
            destination.hasRoute<ChangelogRoute>() -> CHANGELOG
            destination.hasRoute<TroubleshootRoute>() -> TROUBLESHOOT
            else -> null
        }
    }
}

/**
 * True on the page that is the split main panel's root the sidebar opened,
 * whose back is the sidebar's toggle, or the phone's root the drawer opened,
 * whose back is the drawer's button.
 */
@Composable
fun rememberMainPanelRoot(): Boolean {
    val panel = LocalMainPanel.current ?: return false
    val entry = LocalViewModelStoreOwner.current as? NavBackStackEntry ?: return false
    val stack by panel.nav.backStackEntries.collectAsState()
    return (panel.split || panel.drawer) && MainPanel.root(stack.filter { it.destination !is NavGraph })?.id == entry.id && panel.opened(entry)
}

/**
 * A screen's back where it may be the main panel's root (iOS
 * `placeToggle`): [back] everywhere else, the sidebar's toggle there, or
 * on a phone the drawer's button.
 */
@Composable
fun BackOrSidebarToggle(tint: Color = LocalContentColor.current, back: @Composable () -> Unit) {
    if (rememberMainPanelRoot()) return if (LocalMainPanel.current?.split == true) SidebarToggle(tint) else DrawerButton(tint)
    // The call's back, pressed as a finger would ([VoiceTouch]): lit and rippled as the icon button's own state layer.
    val source = rememberVoiceTouchSource()
    Box(Modifier.voiceTouch(CallControl.Back, IconButtonStateLayer, source).indication(source, ripple(bounded = false, radius = 20.dp))) { back() }
}

/** An icon button's state layer, the 40 circle in the middle of its 48 target. */
private val IconButtonStateLayer: Shape = GenericShape { size, _ ->
    val radius = minOf(size.width, size.height) * 20f / 48f
    addOval(Rect(Offset(size.width / 2, size.height / 2), radius))
}

/** The sidebar's button, as iPadOS names it: Hide Sidebar, or Show Sidebar while it is hidden. A 48 target, its 24 glyph [tint]. */
@Composable
fun SidebarToggle(tint: Color = LocalContentColor.current, modifier: Modifier = Modifier) {
    val panel = LocalMainPanel.current ?: return
    IconButton(onClick = panel::toggleSidebar, modifier = modifier.testTag(MainPanelTags.TOGGLE)) {
        androidx.compose.material3.Icon(
            MaterialSymbols.Sidebar,
            stringResource(if (panel.sidebarHidden) R.string.tablet_show_sidebar else R.string.tablet_hide_sidebar),
            tint = tint,
        )
    }
}

/** The phone's ☰ where a root's back would be: opens the drawer. A 48 target, its 24 glyph [tint]. */
@Composable
fun DrawerButton(tint: Color = LocalContentColor.current, modifier: Modifier = Modifier) {
    val panel = LocalMainPanel.current ?: return
    IconButton(onClick = panel::openDrawer, modifier = modifier.testTag(MainPanelTags.DRAWER)) {
        androidx.compose.material3.Icon(MaterialSymbols.Menu, stringResource(R.string.drawer_open), tint = tint)
    }
}

/**
 * The main panel with nothing open (iOS 75715e1c0): desktop's owl in its
 * 128 panel square, centred in the safe area, no words, on the chat's
 * ground. It plays once each time the panel empties and holds its last
 * frame; a tap plays it again. The sidebar's toggle stands where a root's
 * back would.
 */
@Composable
fun MainPanelPlaceholder() {
    val colors = HappyTheme.colors
    val panel = LocalMainPanel.current
    val entry = LocalViewModelStoreOwner.current as? NavBackStackEntry
    val stack = panel?.nav?.backStackEntries?.collectAsState()?.value
    val empty = stack?.lastOrNull { it.destination !is NavGraph }?.id == entry?.id
    // Plays asked for, and whether the panel was empty at the last look: kept through recreation, so a rotation doesn't replay it.
    var requested by rememberSaveable { mutableIntStateOf(0) }
    var wasEmpty by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(empty) {
        if (empty && !wasEmpty) requested++
        wasEmpty = empty
    }
    Box(Modifier.fillMaxSize().background(colors.surface).testTag(MainPanelTags.PLACEHOLDER)) {
        Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), contentAlignment = Alignment.Center) {
            SceneAnimation(StateArt.Owl.raw, requested, onReplay = { requested = it + 1 }, size = TabletShellSpec.placeholderScene)
        }
        Box(
            Modifier.windowInsetsPadding(WindowInsets.statusBars).height(TabletShellSpec.barHeight).padding(start = 4.dp),
            contentAlignment = Alignment.CenterStart,
        ) { SidebarToggle(colors.text) }
    }
}
