package com.slopus.happy.ui.content

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.rememberLifecycleOwner
import com.slopus.happy.ui.NavMotion
import com.slopus.happy.ui.components.LocalPageActive
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.tablet.TabletShellSpec
import com.slopus.happy.ui.theme.HappyTheme

object ContentSidebarSpec {
    /** The least the content keeps beside the sidebar: a phone's width. */
    val contentMin = 360.dp

    /** As wide as the app's own sidebar on the other side. */
    fun width(window: Dp): Dp = TabletShellSpec.sidebarWidth(window)

    /** Beside the content only on a tablet, and where a page [page] wide has room for both. */
    fun fits(window: WindowLayout, page: Dp): Boolean = window.isTablet && page >= contentMin + width(window.width)
}

/**
 * Where the conversation of a task stands on its page. An ordinary task's is
 * the page ([alone]). One with content has it in the sidebar at the page's
 * end: beside the content where there is room ([fits]), else over it, and back
 * returns. A conversation on screen as its task gets content is in the
 * sidebar, [open]. Kept with the page, so it is as it was left after a page
 * over it, a rotation or a recreation.
 */
@Stable
internal class ContentSidebar(open: MutableState<Boolean>, met: MutableState<Boolean>) {
    var open by open
        private set
    /** Whether the conversation has been on this page: from then on it stays as it is, hidden with the sidebar. */
    private var met by met
    var alone by mutableStateOf(false)
        private set
    var fits by mutableStateOf(false)
        internal set

    fun open() { open = true; met = true }
    fun close() { open = false }

    /** The page shows the conversation alone, or ([alone] false) content that has it beside. */
    fun stand(alone: Boolean) {
        if (this.alone != alone) this.alone = alone
        if (alone && !(open && met)) open()
    }

    val composed: Boolean get() = alone || met
    val shown: Boolean get() = alone || open
}

@Composable
internal fun rememberContentSidebar(): ContentSidebar {
    val open = rememberSaveable { mutableStateOf(false) }
    val met = rememberSaveable { mutableStateOf(false) }
    return remember { ContentSidebar(open, met) }
}

/**
 * [content] with [chat] in [sidebar]; null, the chat is the page. The chat is
 * one place in the composition whichever it is, so a task that gets content
 * keeps its words and pictures waiting to be sent, its scroll and its
 * keyboard. Shut, it is neither measured, drawn nor heard, and its lifecycle
 * stops, as a page's under another does.
 */
@Composable
internal fun ContentWithSidebar(sidebar: ContentSidebar, content: (@Composable () -> Unit)?, chat: @Composable () -> Unit) {
    val window = LocalWindowLayout.current
    val direction = LocalLayoutDirection.current
    val density = LocalDensity.current
    var page by remember { mutableStateOf<Dp?>(null) }
    val fits = ContentSidebarSpec.fits(window, page ?: window.width)
    if (sidebar.fits != fits) sidebar.fits = fits
    sidebar.stand(alone = content == null)
    val beside = content != null && fits
    // Over the content it slides in from the end, as a page would; the live turn and a wide window move nothing.
    var moved by remember { mutableStateOf(false) }
    val away by animateFloatAsState(
        if (sidebar.shown) 0f else 1f,
        if (beside || content == null || !moved) snap() else tween(NavMotion.DURATION_MILLIS, easing = NavMotion.easing),
        label = "sidebar",
    )
    LaunchedEffect(content == null) { moved = content != null }
    val focus = LocalFocusManager.current
    LaunchedEffect(sidebar.shown) { if (!sidebar.shown) focus.clearFocus() }
    BackHandler(enabled = content != null && !fits && sidebar.open && LocalPageActive.current, onBack = sidebar::close)
    Layout(
        contents = listOf(
            {
                if (content != null) {
                    val covered = sidebar.open && !fits
                    Box(if (covered) Modifier.focusProperties { canFocus = false }.clearAndSetSemantics { hideFromAccessibility() } else Modifier, propagateMinConstraints = true) {
                        CompositionLocalProvider(LocalWindowLayout provides if (beside && sidebar.open) window.besideEnd(direction) else window) { content() }
                    }
                }
            },
            {
                if (sidebar.composed) {
                    val shown = sidebar.shown
                    val width = ContentSidebarSpec.width(window.width)
                    val owner = rememberLifecycleOwner(maxLifecycle = if (shown) Lifecycle.State.RESUMED else Lifecycle.State.CREATED)
                    CompositionLocalProvider(
                        LocalWindowLayout provides if (beside) window.end(width, direction) else window,
                        // In the sidebar it is no root of the main panel: nothing in it is the other sidebar's toggle.
                        LocalMainPanel provides if (content != null) null else LocalMainPanel.current,
                        LocalLifecycleOwner provides owner,
                        LocalPageActive provides (LocalPageActive.current && shown),
                    ) {
                        Box(
                            Modifier
                                .then(if (shown) Modifier else Modifier.focusProperties { canFocus = false }.clearAndSetSemantics { hideFromAccessibility() })
                                .then(if (content != null) Modifier.testTag(ContentTags.SIDEBAR_COLUMN) else Modifier)
                                .then(if (beside) Modifier.background(HappyTheme.colors.divider).padding(start = hairline()) else Modifier),
                            propagateMinConstraints = true,
                        ) { chat() }
                    }
                }
            },
        ),
        modifier = Modifier.onSizeChanged { size -> with(density) { size.width.toDp() }.let { if (page != it) page = it } },
    ) { (pages, chats), constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        // The hairline between them is a pixel of the sidebar's.
        val end = if (beside) ContentSidebarSpec.width(window.width).roundToPx() + 1 else width
        val column = if (beside && sidebar.open) end else 0
        // Wholly covered, the content keeps the measure it has.
        val under = pages.firstOrNull()?.measure(Constraints.fixed(width - column, height))
        val visible = if (beside) sidebar.open else away < 1f
        val over = chats.firstOrNull()?.takeIf { visible }?.measure(Constraints.fixed(end, height))
        layout(width, height) {
            under?.placeRelative(0, 0)
            over?.placeRelative(if (beside) width - end else (width * away).toInt(), 0)
        }
    }
}

/** The page as it is with the sidebar at its end, which is then no edge of the window. */
private fun WindowLayout.besideEnd(direction: LayoutDirection): WindowLayout =
    if (direction == LayoutDirection.Ltr) copy(safeRight = 0.dp) else copy(safeLeft = 0.dp)

/** The sidebar as its chat sees it: a phone-wide column at the window's end. */
private fun WindowLayout.end(width: Dp, direction: LayoutDirection): WindowLayout =
    if (direction == LayoutDirection.Ltr) WindowLayout.of(width, height, safeRight = safeRight) else WindowLayout.of(width, height, safeLeft = safeLeft)
