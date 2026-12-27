package com.slopus.happy.ui.tablet

import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.backStackEntries

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.rememberDrawerState
import com.slopus.happy.ui.gates.CloudOnboardingRoute
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.navigation.compose.currentBackStackEntryAsState
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.chat.COMPOSE_STARTED
import com.slopus.happy.ui.chat.SHOWN_CHAT
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.home.LocalHomeInSidebar
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.onboarding.OnboardingSettingsRoute
import com.slopus.happy.ui.theme.HappyTheme
import kotlin.math.floor
import kotlinx.coroutines.flow.flowOf

object TabletShellTags {
    const val DETAIL = "tablet.detail"
}

/** happy-ios SplitRules.swift and MainPanelPlaceholderLayout.swift. */
object TabletShellSpec {
    const val SIDEBAR_FRACTION = 0.3f
    /** The least that keeps the account's name and link state whole beside the switcher (iOS 4690d1c91). */
    val sidebarMinWidth = 340.dp
    val sidebarMaxWidth = 360.dp
    /** Desktop's panel square for an empty state's scene. */
    val placeholderScene = 128.dp
    /** A Material top app bar's, where a root's back would stand. */
    val barHeight = 64.dp
    /**
     * What stands off the start edge while there is no drawer (a Happy
     * account, the split): with nothing there, shut and open are the same
     * place, and the drawer a switch or a narrower window brings would
     * start open, Material keeping the anchor nearest where it was.
     */
    val parkedDrawerWidth = 360.dp

    /** 30% of the window, as happy-app's drawer, floored, held to 340–360. */
    fun sidebarWidth(windowWidth: Dp): Dp =
        floor(windowWidth.value * SIDEBAR_FRACTION).dp.coerceIn(sidebarMinWidth, sidebarMaxWidth)
}

/**
 * When the window splits: an account's home to show, a window at least
 * 840 wide (Material expanded), and not on an `onboarding/` route. Signed
 * out it is the first screen, full window. Happy Agent and Happy CLI split
 * alike (iOS 366a43cd0).
 */
object TabletShellRule {
    fun showsShell(hasHome: Boolean, isTablet: Boolean, isOnboardingRoute: Boolean): Boolean =
        hasHome && isTablet && !isOnboardingRoute
}

/**
 * The window around the navigation stack ([content]); happy-ios
 * docs/IPAD.md. On a phone, signed out, or on the first-run screens it is
 * just the stack. Otherwise it splits:
 *
 *     +-----------+---------------------------
 *     |  sidebar: |  main panel: the stack;
 *     |  the      |  Home's page is the owl
 *     |  account's|  (MainPanelPlaceholder)
 *     |  home     |
 *     | 30%,      |
 *     | 340…360   |
 *
 * The sidebar is the account's home itself ([sidebar], under
 * [LocalSidebarHome], so it wears the sidebar's chrome), sending what it
 * opens through the [MainPanel]'s opener: the main panel's new root, at
 * once. The main panel's screens keep their own back; its root's is the
 * sidebar's toggle ([BackOrSidebarToggle]), which hides the sidebar and
 * gives the panel the whole window, kept in local settings (zen mode, the
 * old shell's, so a hidden sidebar stays hidden). The stack keeps its place
 * in the tree whichever way the shell goes, so crossing 840 (rotation, a
 * fold, a resized window) keeps every screen's state.
 *
 * Off the split, an account with a [drawer] (an agent connection's) has it
 * as a modal navigation drawer from the start edge over the stack: the
 * ☰ ([DrawerButton]: home's bar, and a root's back) opens it, and so does
 * a swipe over a root (home, or the place the drawer opened over it), as
 * on iOS. Over a pushed screen (a chat, a page nested in Settings) a
 * swipe from inside goes back instead ([swipeBack]), and the edge is the
 * system's back. A swipe across the open drawer or the scrim
 * beside it shuts it. [drawer] gets the panel, whose drawer opener its
 * picks go through, and what closes it. Back while it is open shuts it.
 */
@Composable
fun TabletShell(
    graph: AppGraph,
    nav: NavHostController,
    hasHome: Boolean,
    sidebar: @Composable (MainPanelOpener) -> Unit,
    drawer: (@Composable (panel: MainPanel, close: () -> Unit) -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    ProvideWindowLayout {
        val window = LocalWindowLayout.current
        val direction = LocalLayoutDirection.current
        val entry by nav.currentBackStackEntryAsState()
        val onboardingRoute = entry?.destination?.hasRoute<OnboardingSettingsRoute>() == true
        val shows = TabletShellRule.showsShell(hasHome, window.isTablet, onboardingRoute)
        val local by graph.localSettings.values.collectAsStateWithLifecycle()
        val hidden = local.zenMode
        val panel = remember(nav, graph) {
            MainPanel(nav).apply { onToggleSidebar = { graph.localSettings.change { it.copy(zenMode = !it.zenMode) } } }
        }
        // Read by the pages below in this same pass.
        if (panel.split != shows) panel.split = shows
        if (panel.sidebarHidden != hidden) panel.sidebarHidden = hidden
        val drawing = drawer != null && !shows
        if (panel.drawer != drawing) panel.drawer = drawing
        val drawerState = rememberDrawerState(DrawerValue.Closed)
        val shortcuts = com.slopus.happy.ui.spaces.LocalOpenedSpaces.current
        LaunchedEffect(entry, drawing, drawerState.targetValue) { shortcuts?.revealed = null }
        val scope = rememberCoroutineScope()
        panel.onOpenDrawer = { if (panel.drawer) scope.launch { drawerState.open() } }
        panel.onCloseDrawer = { if (drawerState.isOpen) scope.launch { drawerState.close() } }
        LaunchedEffect(drawing) { if (!drawing) drawerState.snapTo(DrawerValue.Closed) }
        // Back shuts the open drawer, and nothing under it: composed as it opens, so it is the newest handler, before the pages' own.
        if (drawing && drawerState.targetValue == DrawerValue.Open) BackHandler { scope.launch { drawerState.close() } }
        // A Happy Cloud server's onboarding is a gate over home: no swipe round it.
        val gated = entry?.destination?.hasRoute<CloudOnboardingRoute>() == true
        val stack by nav.backStackEntries.collectAsState()
        val screens = stack.filter { it.destination !is NavGraph }
        // Home, or the place the drawer opened over it: a swipe opens the drawer there, as on iOS.
        val home = screens.indexOfFirst { it.destination.hasRoute<HomeRoute>() }
        val back = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
        val atRoot = home >= 0 && (screens.size == home + 1 || (screens.size == home + 2 && panel.opened(screens.last())))

        Row(Modifier.fillMaxSize().pointerInput(shortcuts) {
            // A tap outside all shortcut rows dismisses the action without consuming the tap.
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Final)
                if (shortcuts?.insideDown != down.uptimeMillis) shortcuts?.revealed = null
            }
        }) {
            if (shows && !hidden) {
                val width = TabletShellSpec.sidebarWidth(window.width)
                val root = MainPanel.root(screens)
                // The session a compose chat at the root has started, or the tab it switched to in place, so its row shows selected.
                val chat = root?.takeIf { it.destination.hasRoute<SessionRoute>() }?.savedStateHandle
                val started by remember(root) { chat?.getStateFlow<String?>(COMPOSE_STARTED, null) ?: flowOf(null) }.collectAsStateWithLifecycle(null)
                val shown by remember(root) { chat?.getStateFlow<String?>(SHOWN_CHAT, null) ?: flowOf(null) }.collectAsStateWithLifecycle(null)
                val selected = remember(root, started, shown, screens.lastOrNull()) { MainPanel.selected(screens) }
                Box(Modifier.width(width).fillMaxHeight().testTag(SidebarTags.SIDEBAR)) {
                    CompositionLocalProvider(
                        LocalWindowLayout provides window.sidebar(width, direction),
                        LocalSidebarHome provides SidebarHome(selected),
                    ) { sidebar(panel.opener) }
                    Box(Modifier.align(Alignment.CenterEnd).width(hairline()).fillMaxHeight().background(HappyTheme.colors.divider))
                }
            }
            Box(Modifier.weight(1f).fillMaxHeight().testTag(TabletShellTags.DETAIL)) {
                // Beside the sidebar, the main panel's inner side is no edge of the window.
                val detail = if (shows && !hidden) window.besideSidebar(direction) else window
                // Always in the tree, so the stack keeps its place as the drawer comes and goes.
                ModalNavigationDrawer(
                    drawerContent = {
                        if (drawing && drawer != null) drawer(panel) { scope.launch { drawerState.close() } }
                        else Box(Modifier.width(TabletShellSpec.parkedDrawerWidth).fillMaxHeight())
                    },
                    drawerState = drawerState,
                    // Material's drag, anywhere over the screen and the open sheet: a swipe that starts in the system's
                    // back gesture inset at the window's edge stays the system's (predictive) back. Shut, only over a root.
                    gesturesEnabled = drawing && (drawerState.isOpen || (!gated && atRoot)),
                ) {
                    // Over a pushed screen (a chat, a page nested in Settings) a swipe toward the closed side goes back, as on iOS;
                    // never over a web page, whose sideways drags are its own (a map's pan).
                    val swipesBack = drawing && !atRoot && !gated && screens.lastOrNull()?.let(panel::holdsDrags) != true
                    Box(if (swipesBack) Modifier.fillMaxSize().swipeBack(direction) { back?.onBackPressed() } else Modifier.fillMaxSize()) {
                        CompositionLocalProvider(
                            LocalWindowLayout provides detail,
                            LocalHomeInSidebar provides shows,
                            LocalMainPanel provides panel,
                            content = content,
                        )
                        if (shortcuts?.revealed != null) BackHandler { shortcuts.revealed = null }
                    }
                }
            }
        }
    }
}

/** The window as the pane beside the sidebar sees it: its sidebar side is safe. */
private fun WindowLayout.besideSidebar(direction: LayoutDirection): WindowLayout =
    if (direction == LayoutDirection.Ltr) copy(safeLeft = 0.dp) else copy(safeRight = 0.dp)

/** The sidebar as its home sees it: a phone-wide column, its window side unsafe as the window's is. */
private fun WindowLayout.sidebar(width: Dp, direction: LayoutDirection): WindowLayout =
    if (direction == LayoutDirection.Ltr) WindowLayout.of(width, height, safeLeft = safeLeft) else WindowLayout.of(width, height, safeRight = safeRight)

/**
 * A swipe toward the end side, from anywhere over the screen, goes back
 * once it is let go past [SwipeBackSpec.distance] or flung: through the
 * back dispatcher, so a page's own back (a dirty form's question) still
 * has its say. It claims the drag once past the touch slop, so the row
 * under the finger takes no tap; what scrolls sideways under it (a pager,
 * a horizontal list) consumes the drag first and keeps it.
 */
private fun Modifier.swipeBack(direction: LayoutDirection, onBack: () -> Unit): Modifier = pointerInput(direction) {
    val sign = if (direction == LayoutDirection.Rtl) -1f else 1f
    val distance = SwipeBackSpec.distance.toPx()
    val fling = SwipeBackSpec.velocity.toPx()
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        var dx = 0f
        val slop = awaitHorizontalTouchSlopOrCancellation(down.id) { change, over ->
            // Only toward the end side; the other way and up and down are the screen's.
            if (over * sign > 0) { change.consume(); dx = over }
        } ?: return@awaitEachGesture
        val tracker = VelocityTracker().apply { addPointerInputChange(slop) }
        val done = horizontalDrag(slop.id) { change ->
            dx += change.positionChange().x
            tracker.addPointerInputChange(change)
            change.consume()
        }
        if (done && (dx * sign > distance || tracker.calculateVelocity().x * sign > fling)) onBack()
    }
}

object SwipeBackSpec {
    val distance = 80.dp
    val velocity = 800.dp
}
