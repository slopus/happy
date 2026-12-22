package com.slopus.happy.ui.stickers

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.slopus.happy.R
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerArt
import com.slopus.happy.ui.chat.MessageLiftSpec
import com.slopus.happy.ui.components.PagePopup
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object StickerHoldSpec {
    /** The held sticker's longest side. */
    const val LONGEST = 220f
    val gap = 20.dp
    val emoji = happyTextStyle(fontSize = 28, lineHeight = 36)
}

/** What a sticker is called aloud: "Sticker, " and its description. */
@Composable
internal fun stickerLabel(description: String): String =
    if (description.isBlank()) stringResource(R.string.stickers_sticker) else stringResource(R.string.stickers_described, description.trim())

/** The sticker under a held finger, shown large ([StickerPreview]) until it lifts. */
@Stable
class StickerHold {
    var held by mutableStateOf<Sticker?>(null)
        internal set
}

/**
 * One sticker in a grid: a square as wide as its column, the sticker in the
 * middle at [longest] on its longest side and still. A tap is [onTap]; held,
 * it shows large and plays ([StickerPreview]) until the finger lifts.
 */
@Composable
internal fun StickerCell(sticker: Sticker, art: StickerArt, longest: Float, hold: StickerHold, modifier: Modifier = Modifier, outlined: Boolean = false, play: StickerPlay? = null, onTap: () -> Unit) {
    val tap by rememberUpdatedState(onTap)
    val haptics = LocalHapticFeedback.current
    val label = stickerLabel(sticker.description)
    val picture = remember(sticker) { StickerPicture.of(sticker) }
    Box(
        modifier
            .fillMaxWidth()
            .aspectRatio(1f)
            .clearAndSetSemantics {
                contentDescription = label
                role = Role.Button
                onClick { tap(); true }
            }
            .pointerInput(sticker.id) {
                detectTapGestures(
                    onPress = {
                        try {
                            tryAwaitRelease()
                        } finally {
                            if (hold.held?.id == sticker.id) hold.held = null
                        }
                    },
                    onLongPress = {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        hold.held = sticker
                    },
                    onTap = { tap() },
                )
            },
        contentAlignment = Alignment.Center,
    ) {
        StickerView(picture, art, picture.size(longest), outlined = outlined, play = play)
    }
}

/**
 * The held sticker over the whole window, veiled as a lifted message's chat
 * is: 220 on its longest side with its outline and shadow, playing once, its
 * emoji 20 over it.
 */
@Composable
internal fun StickerPreview(hold: StickerHold, art: StickerArt) {
    val sticker = hold.held ?: return
    val colors = HappyTheme.colors
    val picture = remember(sticker) { StickerPicture.of(sticker) }
    val play = remember(sticker) { StickerPlay() }
    PagePopup(WholeWindow, properties = PopupProperties(focusable = false, clippingEnabled = false)) {
        Column(
            Modifier.fillMaxSize().background(if (colors.dark) MessageLiftSpec.dimDark else MessageLiftSpec.dimLight).testTag(StickerTags.PREVIEW),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(StickerHoldSpec.gap, Alignment.CenterVertically),
        ) {
            if (sticker.emoji.isNotEmpty()) Text(sticker.emoji.take(MAX_EMOJI).joinToString(" "), style = StickerHoldSpec.emoji)
            StickerView(picture, art, picture.size(StickerHoldSpec.LONGEST), play = play)
        }
        LaunchedEffect(play) { play.play() }
    }
}

private const val MAX_EMOJI = 5

private object WholeWindow : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize) = IntOffset.Zero
}
