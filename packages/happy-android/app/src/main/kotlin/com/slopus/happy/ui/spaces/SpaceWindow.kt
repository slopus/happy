package com.slopus.happy.ui.spaces

import android.os.Build
import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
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
            // The edge-to-edge document treats the keyboard as a safe-area obstruction. Keep its
            // viewport stable and supply the union below so bars and the keyboard never double count.
            shown.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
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
