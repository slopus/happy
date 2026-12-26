package com.slopus.happy.ui.spaces

import android.os.Build
import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.slopus.happy.R
import com.slopus.happy.ui.browser.BrowserAppMode.Sides
import com.slopus.happy.ui.browser.SpaceInsets
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.PageDialog
import com.slopus.happy.ui.theme.HappyTheme

/** One full window like an artifact app, including over a tablet split. Back is always native. */
@Composable
internal fun SpaceWindow(back: () -> Unit, content: @Composable (SpaceInsets) -> Unit) {
    var open by remember { mutableStateOf(true) }
    if (!open) return
    val leave = { if (open) { open = false; back() } }
    PageDialog(leave, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false, dismissOnClickOutside = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        DisposableEffect(window) {
            val shown = window ?: return@DisposableEffect onDispose {}
            shown.setDimAmount(0f)
            // Keep Compose's dialog soft-input mode. Pre-31 devices need resize for IME insets.
            shown.attributes = shown.attributes.apply {
                layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
            val bars = WindowCompat.getInsetsController(shown, shown.decorView)
            bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars.hide(WindowInsetsCompat.Type.systemBars())
            onDispose { bars.show(WindowInsetsCompat.Type.systemBars()) }
        }
        val density = LocalDensity.current
        val safe = WindowInsets.systemBars.union(WindowInsets.displayCutout).union(WindowInsets.ime)
        val sides = with(density) {
            Sides(safe.getTop(density).toDp().value, safe.getRight(density, LayoutDirection.Ltr).toDp().value,
                safe.getBottom(density).toDp().value, safe.getLeft(density, LayoutDirection.Ltr).toDp().value)
        }
        SpaceFrame(sides, leave, content)
    }
}

/** The host reserves the 48 dp touch target and its margins. The WebView itself always fills the window. */
@Composable
internal fun SpaceFrame(safe: Sides, back: () -> Unit, content: @Composable (SpaceInsets) -> Unit) {
    val margin = 8.dp
    val target = 48.dp
    val clear = safe.copy(top = safe.top + (target + margin * 2).value)
    val insets = remember { SpaceInsets(clear) }
    SideEffect { insets.layout(clear) }
    Box(Modifier.fillMaxSize().background(HappyTheme.colors.surface).testTag("space.viewer"), contentAlignment = Alignment.Center) {
        content(insets)
        val start = if (androidx.compose.ui.platform.LocalLayoutDirection.current == LayoutDirection.Rtl) safe.right else safe.left
        IconButton(
            onClick = back,
            modifier = Modifier.align(Alignment.TopStart).padding(start = start.dp + margin, top = safe.top.dp + margin)
                .size(target).testTag("space.back").background(Color.Black.copy(alpha = 0.66f), CircleShape),
        ) {
            Icon(Ionicon.ArrowBack, 24.dp, Color.White, contentDescription = stringResource(R.string.common_back))
        }
    }
}

/**
 * The Space's own controls, mirroring the back button at the window's top end (`space.controls`): who
 * else is on it ([ViewersSlot], the same slot documents and conversations wear) and, for a Space the
 * reader may share, Share, on the same 66% black ground. While it is on screen the viewers stream
 * names it, which also tells the server a share of it was seen; opened here, a new share stops being
 * new at once. Beside them Edit ([edit]), the Space's name and picture, greyed for whoever may not
 * change it. Viewers and Share only where the server has shares ([AgentSession.sharesAvailable]); a draft names nothing.
 */
@Composable
internal fun SpacePresence(session: com.slopus.happy.agent.AgentSession, space: com.slopus.happy.spaces.Space, preview: Boolean, onShareLink: (() -> Unit)? = null, edit: (() -> Unit)? = null) {
    val shares by session.sharesAvailable.collectAsStateWithLifecycle()
    val sheet = com.slopus.happy.ui.shares.LocalShareSheet.current
    LaunchedEffect(shares, space.id) { if (shares) session.shares.seen(com.slopus.happy.shares.ShareItem.Space(space.id)) }
    // Share: the app's share sheet on the Space's link, put up from this window, which the stack's own can't draw over.
    val shareable = if (onShareLink != null && sheet != null) com.slopus.happy.ui.shares.Shareable(com.slopus.happy.agent.HappyLink.Space(space.id), space.title) else null
    if (!shares && shareable == null && edit == null) return
    SpaceControls {
        if (shares && !preview) com.slopus.happy.ui.viewers.ViewersSlot(session, com.slopus.happy.viewers.ViewerTarget.space(space.id))
        if (edit != null) SpaceEditButton(space.editable, edit)
        if (shareable != null && sheet != null) {
            var open by remember { mutableStateOf(false) }
            IconButton(onClick = { open = true }, modifier = Modifier.size(48.dp).testTag("space.share")) {
                Icon(Ionicon.Share, 22.dp, Color.White, contentDescription = stringResource(R.string.share_sheet_share))
            }
            if (open) com.slopus.happy.ui.shares.ShareSheetModal(sheet, shareable) { open = false }
        }
    }
}

/** Edit in the Space's own controls: white, greyed where it isn't the person's ([enabled]). */
@Composable
internal fun SpaceEditButton(enabled: Boolean, onEdit: () -> Unit) {
    IconButton(onClick = onEdit, enabled = enabled, modifier = Modifier.size(48.dp).testTag("space.edit")) {
        Icon(Ionicon.CreateOutline, 22.dp, Color.White.copy(alpha = if (enabled) 1f else 0.38f), contentDescription = stringResource(R.string.entity_icon_edit))
    }
}

/** A 48-high capsule at the window's top end, 8 in from the safe area, as [SpaceFrame]'s back button is at its start. */
@Composable
internal fun SpaceControls(content: @Composable RowScope.() -> Unit) {
    val density = LocalDensity.current
    val safe = WindowInsets.systemBars.union(WindowInsets.displayCutout)
    val direction = androidx.compose.ui.platform.LocalLayoutDirection.current
    val top = with(density) { safe.getTop(density).toDp() }
    val end = with(density) { (if (direction == LayoutDirection.Rtl) safe.getLeft(density, direction) else safe.getRight(density, direction)).toDp() }
    Box(Modifier.fillMaxSize()) {
        Row(
            Modifier.align(Alignment.TopEnd).padding(end = end + 8.dp, top = top + 8.dp).height(48.dp)
                .background(Color.Black.copy(alpha = 0.66f), CircleShape).padding(horizontal = 4.dp).testTag("space.controls"),
            verticalAlignment = Alignment.CenterVertically,
            content = content,
        )
    }
}
