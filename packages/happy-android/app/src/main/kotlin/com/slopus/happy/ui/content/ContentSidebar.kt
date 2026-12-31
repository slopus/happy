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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.rememberLifecycleOwner
import com.slopus.happy.R
import com.slopus.happy.ui.NavMotion
import com.slopus.happy.ui.components.LocalPageActive
import com.slopus.happy.ui.components.LocalPageLeaving
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.Panel
import com.slopus.happy.ui.layout.PanelDividerHandle
import com.slopus.happy.ui.layout.PanelRules
import com.slopus.happy.ui.layout.WidthClass
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.layout.fromEnd
import com.slopus.happy.ui.layout.rememberHinge
import com.slopus.happy.ui.layout.rememberPanelDivider
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.theme.HappyTheme

/**
 * Where the conversation of a task stands on its page. An ordinary task's is
 * the page ([alone]). One with content has it in the sidebar at the page's
 * end: beside the content where there is room ([PanelRules.fits]), the app's
 * own sidebar giving way if that is what it takes, else over it, and back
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
        private set
    /** Folded while the person was in the content: that stays in front, and the conversation is beside it again once there is room. */
    private var behind by mutableStateOf(false)

    fun open() { open = true; met = true; behind = false }
    fun close() { open = false; behind = false }

    /** There is room beside the content, or no longer; [writing], the content has the keyboard. */
    fun fit(fits: Boolean, writing: Boolean) {
        if (this.fits == fits) return
        this.fits = fits
        behind = !fits && open && writing
    }

    /** Open with content on the page: beside it, the two may have the room of the app's own sidebar. */
    val paired: Boolean get() = !alone && open

    /** The page shows the conversation alone, or ([alone] false) content that has it beside. */
    fun stand(alone: Boolean) {
        if (this.alone != alone) this.alone = alone
        if (alone && !(open && met)) open()
    }

    val composed: Boolean get() = alone || met
    val shown: Boolean get() = alone || (open && !behind)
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
    val panel = LocalMainPanel.current
    val home = panel?.home
    val fits = PanelRules.fits(window, home)
    // Read as the room goes, and never a reason to compose.
    var writing by remember { mutableStateOf(false) }
    sidebar.fit(fits, Snapshot.withoutReadObservation { writing })
    sidebar.stand(alone = content == null)
    val beside = content != null && fits
    val open = beside && sidebar.shown
    // The shell hears of it while the page is on screen, its slide away included: nothing is laid out anew under that.
    val onScreen = LocalPageActive.current || LocalPageLeaving.current
    DisposableEffect(panel, sidebar, onScreen) {
        if (onScreen) panel?.pair = sidebar
        onDispose { if (panel?.pair === sidebar) panel.pair = null }
    }
    val divider = rememberPanelDivider(Panel.Conversation)
    val room = window.width - (home?.let { PanelRules.home(window, it, pair = true) } ?: 0.dp)
    val range = PanelRules.conversationRange(room)
    val hinge = rememberHinge()
    val place = PanelRules.place(PanelRules.conversationPreferred(window.width, divider.width), range, hinge?.fromEnd(window.width, direction), hinge?.separating == true, room)
    // Over the content it slides in from the end, as a page would; the live turn and a wide window move nothing.
    var moved by remember { mutableStateOf(false) }
    val away by animateFloatAsState(
        if (sidebar.shown) 0f else 1f,
        if (beside || content == null || !moved) snap() else tween(NavMotion.DURATION_MILLIS, easing = NavMotion.easing),
        label = "sidebar",
    )
    LaunchedEffect(content == null) { moved = content != null }
    val focus = LocalFocusManager.current
    // What is typed in the content stays under the cursor.
    LaunchedEffect(sidebar.shown) { if (!sidebar.shown && !writing) focus.clearFocus() }
    BackHandler(enabled = content != null && !fits && sidebar.shown && LocalPageActive.current, onBack = sidebar::close)
    Layout(
        contents = listOf(
            {
                if (content != null) {
                    val covered = sidebar.shown && !fits
                    Box(Modifier.onFocusChanged { writing = it.hasFocus }.then(if (covered) Modifier.focusProperties { canFocus = false }.clearAndSetSemantics { hideFromAccessibility() } else Modifier), propagateMinConstraints = true) {
                        CompositionLocalProvider(LocalWindowLayout provides if (open) window.besideEnd(room - place.width - place.gap, direction) else window) { content() }
                    }
                }
            },
            {
                if (sidebar.composed) {
                    val shown = sidebar.shown
                    val owner = rememberLifecycleOwner(maxLifecycle = if (shown) Lifecycle.State.RESUMED else Lifecycle.State.CREATED)
                    CompositionLocalProvider(
                        LocalWindowLayout provides if (beside) window.end(place.width, direction) else window,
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
            {
                if (open && !place.held) PanelDividerHandle(
                    divider, place.width, range, toEnd = false, stringResource(R.string.panel_resize_conversation), Modifier.testTag(ContentTags.DIVIDER),
                )
            },
        ),
        modifier = if (beside) Modifier.background(HappyTheme.colors.surface) else Modifier,
    ) { (pages, chats, handles), constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        // The hairline between them is a pixel of the sidebar's.
        val laid = place.width.roundToPx()
        val end = if (beside) minOf(laid + 1, width) else width
        val column = if (open) minOf(end + place.gap.roundToPx(), width) else 0
        // Wholly covered, the content keeps the measure it has.
        val under = pages.firstOrNull()?.measure(Constraints.fixed(width - column, height))
        val visible = if (beside) open else away < 1f
        val over = chats.firstOrNull()?.takeIf { visible }?.measure(Constraints.fixed(end, height))
        val handle = handles.firstOrNull()?.measure(Constraints.fixedHeight(height))
        layout(width, height) {
            under?.placeRelative(0, 0)
            // Dragged, the conversation goes along as it is, over the content; both are laid out as the finger rests.
            val moved = if (handle != null) divider.moved(laid) else 0
            when {
                over == null -> Unit
                moved != 0 -> over.placeRelativeWithLayer(width - end - moved, 0)
                else -> over.placeRelative(if (beside) width - end else (width * away).toInt(), 0)
            }
            handle?.placeRelative(width - end - moved - handle.width / 2, 0)
        }
    }
}

/** The page [pane] wide with the sidebar at its end, which is then no edge of the window: a pane as narrow as a phone has a phone's margins. */
private fun WindowLayout.besideEnd(pane: Dp, direction: LayoutDirection): WindowLayout {
    val content = ContentTokens.of(WidthClass.of(pane))
    return if (direction == LayoutDirection.Ltr) copy(content = content, safeRight = 0.dp) else copy(content = content, safeLeft = 0.dp)
}

/** The sidebar as its chat sees it: a phone-wide column at the window's end. */
private fun WindowLayout.end(width: Dp, direction: LayoutDirection): WindowLayout =
    if (direction == LayoutDirection.Ltr) WindowLayout.of(width, height, safeRight = safeRight) else WindowLayout.of(width, height, safeLeft = safeLeft)
