package com.slopus.happy.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object ToastTags {
    const val TOAST = "toast"
    const val TEXT = "toast.text"
    const val CLOSE = "toast.close"
}

object ToastSpec {
    /** From the status bar and the screen's sides. */
    val margin = 12.dp
    val maxWidth = 440.dp
    val radius = 16.dp
    /** One line's height: the close button's target. */
    val minHeight = 48.dp
    val close = 48.dp
    val closeIcon = 18.dp
    val textStart = 16.dp
    val textVertical = 14.dp
    val elevation = 6.dp
    /** How much of the theme's warning colour its ground takes, over the surface. */
    const val WARNING_TINT = 0.22f
    const val ENTER_MS = 250
    const val EXIT_MS = 180
}

/** What a [Toast] is saying: something that didn't work, or only that something happened. */
enum class ToastTone { Warning, Notice }

/**
 * A message over the top of a screen: what the person just did that didn't
 * work and can be tried again ([ToastTone.Warning], on a warning-coloured
 * ground), or a quiet word that something happened ([ToastTone.Notice], on
 * the surface). Its words are in the regular text colour and weight either
 * way.
 *
 * It is laid over the screen, inside the status bar's inset, and takes no
 * room in it: the screen under it is exactly as it is with no toast.
 * Called last in the screen's root [Box], it slides down from the top as
 * [text] becomes one, and back up when it is null again. A new [text]
 * while one shows takes its place where it is. It stays until the caller
 * drops it: on its close button ([onClose]), when the person acts again
 * (types, presses the screen's action), or with the screen. No timer puts
 * it away. As tall as its words need at any text size, never cut short.
 * TalkBack reads it as it comes and as it changes (a polite live region).
 */
@Composable
fun BoxScope.Toast(text: String?, onClose: () -> Unit, modifier: Modifier = Modifier, tone: ToastTone = ToastTone.Warning) {
    // What it last said, kept while it slides away.
    var shown by remember { mutableStateOf(text.orEmpty() to tone) }
    if (text != null) shown = text to tone
    AnimatedVisibility(
        visible = text != null,
        enter = slideInVertically(tween(ToastSpec.ENTER_MS, easing = PopupMotion.enterEasing)) { -it } + fadeIn(tween(ToastSpec.ENTER_MS)),
        exit = slideOutVertically(tween(ToastSpec.EXIT_MS, easing = PopupMotion.exitEasing)) { -it } + fadeOut(tween(ToastSpec.EXIT_MS)),
        modifier = modifier.align(Alignment.TopCenter).windowInsetsPadding(WindowInsets.statusBars.union(WindowInsets.displayCutout)),
    ) {
        val colors = HappyTheme.colors
        val shape = RoundedCornerShape(ToastSpec.radius)
        val ground = when (shown.second) {
            ToastTone.Warning -> colors.boxWarning.border.copy(alpha = ToastSpec.WARNING_TINT).compositeOver(colors.surface)
            ToastTone.Notice -> colors.surface
        }
        Row(
            Modifier
                .padding(ToastSpec.margin)
                .widthIn(max = ToastSpec.maxWidth)
                .fillMaxWidth()
                .shadow(ToastSpec.elevation, shape)
                .clip(shape)
                .background(ground)
                .heightIn(min = ToastSpec.minHeight)
                .testTag(ToastTags.TOAST),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                shown.first,
                style = happyTextStyle(fontSize = 15, lineHeight = 20),
                color = colors.text,
                modifier = Modifier
                    .weight(1f)
                    .padding(start = ToastSpec.textStart, top = ToastSpec.textVertical, bottom = ToastSpec.textVertical)
                    .semantics { liveRegion = LiveRegionMode.Polite }
                    .testTag(ToastTags.TEXT),
            )
            Box(
                Modifier
                    .size(ToastSpec.close)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = ripple(bounded = false, radius = ToastSpec.close / 2),
                        role = Role.Button,
                        onClick = onClose,
                    )
                    .testTag(ToastTags.CLOSE),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Ionicon.Close, ToastSpec.closeIcon, colors.textSecondary, contentDescription = stringResource(R.string.toast_close))
            }
        }
    }
}
