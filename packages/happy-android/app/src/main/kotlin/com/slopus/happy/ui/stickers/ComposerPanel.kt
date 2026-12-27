package com.slopus.happy.ui.stickers

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.slopus.happy.stickers.KeyboardHeights
import com.slopus.happy.ui.components.PageBackHandler
import com.slopus.happy.ui.conversation.KeyboardLift
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

object ComposerPanelSpec {
    /** Where no keyboard was seen yet on this shape of window, a common one's height over the navigation bar. */
    val height = 290.dp
    /** That guess never takes more of the window than this: a phone on its side keeps its composer. */
    const val SHARE = 0.55f
    /** While its search is typed in, what shows of it over the keyboard, where the window has the room. */
    val searching = 230.dp
    val searchingLeast = 100.dp
    /** Kept over a panel being searched: the bar, one line of the composer. */
    val clear = 150.dp
    /** How long a keyboard asked for, or away, has before the panel goes without it: nothing moves meanwhile, so a slow phone's has time. */
    const val KEYBOARD_MS = 2_500L
    /** That with a hardware keyboard, once none came: it is likely to be typed on alone. */
    const val HARDWARE_MS = 600L
    /** How long the keyboard stays put before what was asked of it a moment ago is over: taps on the smiley outrun it. */
    const val QUIET_MS = 500L
}

/** The composer's own field, as the panel writes in it. */
internal interface PanelField {
    /** [emoji] at the caret, in place of what is selected. */
    fun insert(emoji: String)

    /** One backspace. */
    fun erase()

    /** Takes the keyboard. */
    fun type()
}

/**
 * The composer's emoji and sticker panel ([ComposerPanelHost] draws it, the
 * composer's smiley opens it): a second keyboard. It takes the keyboard's
 * place at the keyboard's height, so going from one to the other moves
 * neither the composer nor the transcript.
 */
@Stable
class ComposerPanel(internal val keyboard: KeyboardLift) {
    var open by mutableStateOf(false)
        private set

    /** Its search field has the caret: the keyboard then is the panel's, which stands over it. */
    internal var searching by mutableStateOf(false)

    /** The keyboard is on its way to the panel's place: the panel stays under it until it is up. */
    internal var typing by mutableStateOf(false)
        private set

    /** The keyboard was asked away, or up, and may not have answered yet. */
    internal var unanswered = false

    internal var field: PanelField? = null

    fun open() {
        open = true
        typing = false
    }

    fun close() {
        open = false
        typing = false
        searching = false
        unanswered = false
    }

    /** Back to the keyboard. */
    fun type() {
        taken()
        field?.type()
    }

    /** The keyboard comes in the panel's place, asked or by itself (the composer tapped). */
    internal fun taken() {
        open = false
        typing = true
        searching = false
    }
}

@Composable
fun rememberComposerPanel(keyboard: KeyboardLift): ComposerPanel = remember(keyboard) { ComposerPanel(keyboard) }

/**
 * Where [panel] stands: at the foot of the page over the dock, on the
 * surface, over the navigation bar, as high as the keyboard last was on
 * this shape of window ([com.slopus.happy.stickers.KeyboardHeights];
 * [ComposerPanelSpec.height] before one was seen, at most 55% of the
 * window). It rises and falls on the keyboard's own motion, only drawn on
 * the way. Swapping with the keyboard, the composer holds until the
 * keyboard's motion begins and goes with that ([KeyboardLift.toPanel],
 * [KeyboardLift.toKeyboard]): it doesn't move at all where they are as
 * tall. What the smiley was tapped to last is what comes, however fast. The
 * composer's field taking the keyboard closes it under the keyboard; Back
 * closes it. While its own search has the keyboard it stands over it. No
 * longer [offered] (the server's owners turned stickers off), it closes as
 * Back closes it, its search's keyboard with it.
 */
@Composable
internal fun BoxScope.ComposerPanelHost(panel: ComposerPanel, offered: Boolean, content: @Composable () -> Unit) {
    val keyboard = panel.keyboard
    val density = LocalDensity.current
    val window = LocalWindowInfo.current.containerSize.height
    val bar = WindowInsets.navigationBars.getBottom(density)
    val soft = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current
    val configuration = LocalConfiguration.current
    val hardware by rememberUpdatedState(configuration.keyboard != Configuration.KEYBOARD_NOKEYS && configuration.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO)
    val heights = KeyboardHeights.get(LocalContext.current)
    LaunchedEffect(panel, offered) {
        if (offered || !(panel.open || panel.typing)) return@LaunchedEffect
        if (panel.searching) {
            focus.clearFocus()
            soft?.hide()
        }
        panel.close()
    }
    DisposableEffect(panel) {
        onDispose {
            panel.close()
            keyboard.settled()
            keyboard.setPanel(0)
        }
    }
    LaunchedEffect(keyboard) { keyboard.slides() }
    // Its size, not all of the configuration: a split sliding for the keyboard changes that too, in the middle of the swap.
    LaunchedEffect(panel, panel.open, panel.typing, window, density, configuration.screenWidthDp, configuration.screenHeightDp, keyboard.bent) {
        suspend fun height(): Int = with(density) {
            // A keyboard that was there left the composer its room; the guess has to see to it.
            val last = keyboard.shape?.let { heights.height(it) }
            last?.dp?.roundToPx()?.coerceAtMost(window - bar) ?: ComposerPanelSpec.height.roundToPx().coerceAtMost((window * ComposerPanelSpec.SHARE).toInt())
        }
        fun over(typing: Int): Int = with(density) {
            val room = window - bar - typing - ComposerPanelSpec.clear.roundToPx()
            typing + room.coerceIn(ComposerPanelSpec.searchingLeast.roundToPx(), ComposerPanelSpec.searching.roundToPx())
        }
        suspend fun until(ms: Long, check: () -> Boolean): Boolean = withTimeoutOrNull(ms) { snapshotFlow(check).first { it } } != null

        /** The panel is where it was going, on a motion of its own too. */
        suspend fun arrived() {
            snapshotFlow { keyboard.sliding }.first { !it }
        }

        /** The keyboard is away, and nothing asked of it before brings it back. */
        suspend fun leaves(): Boolean {
            while (true) {
                soft?.hide()
                if (!until(ComposerPanelSpec.KEYBOARD_MS) { keyboard.typingTo == 0 && keyboard.typing == 0 && !keyboard.floating }) return false
                if (!panel.unanswered || !until(ComposerPanelSpec.QUIET_MS) { keyboard.typingTo > 0 }) return true
            }
        }

        /** The keyboard is up and still, and nothing asked of it before takes it away. */
        suspend fun comes(): Boolean {
            if (!until(if (hardware && keyboard.absent) ComposerPanelSpec.HARDWARE_MS else ComposerPanelSpec.KEYBOARD_MS) { keyboard.typingTo > 0 || keyboard.floating }) {
                keyboard.absent = hardware
                return false
            }
            while (true) {
                if (keyboard.floating) return false
                snapshotFlow { keyboard.typingRests || keyboard.typingTo == 0 }.first { it }
                if (keyboard.typingRests && !(panel.unanswered && until(ComposerPanelSpec.QUIET_MS) { !keyboard.typingRests })) return true
                if (keyboard.typingTo == 0 && !until(ComposerPanelSpec.QUIET_MS) { keyboard.typingTo > 0 }) return false
            }
        }

        if (panel.open) {
            keyboard.learnHeight()
            val height = height()
            if (!panel.searching && (keyboard.typingTo > 0 || keyboard.typing > 0 || keyboard.floating || panel.unanswered)) {
                keyboard.toPanel(height)
                val away = try {
                    val away = leaves()
                    if (away) arrived()
                    panel.unanswered = false
                    away
                } catch (e: CancellationException) {
                    panel.unanswered = panel.open || panel.typing
                    throw e
                } finally {
                    keyboard.settled()
                }
                if (!away) return@LaunchedEffect panel.close()
            }
            snapshotFlow { keyboard.typingTo to panel.searching }.distinctUntilChanged().collectLatest { (typing, searching) ->
                when {
                    typing > 0 && !searching -> panel.taken()
                    typing > 0 -> keyboard.movePanel(over(typing))
                    else -> keyboard.movePanel(height)
                }
            }
        } else if (panel.typing) {
            keyboard.toKeyboard()
            val up = try {
                val up = comes()
                if (up) arrived()
                panel.unanswered = false
                up
            } catch (e: CancellationException) {
                panel.unanswered = panel.open || panel.typing
                throw e
            } finally {
                keyboard.settled()
            }
            if (up) {
                // From over the keyboard its search had, or a height it took meanwhile.
                keyboard.movePanel(keyboard.typingTo)
                keyboard.setPanel(0)
            }
            panel.close()
        } else if (keyboard.panel > 0) {
            keyboard.movePanel(0)
        }
    }
    val shown by remember(panel) { derivedStateOf { panel.open || panel.typing || keyboard.panel > 0 } }
    if (!shown) return
    PageBackHandler(panel.open || panel.typing) { panel.close() }
    Box(
        Modifier
            .align(Alignment.BottomCenter)
            .fillMaxWidth()
            .graphicsLayer { translationY = (keyboard.panelSpan - keyboard.panel).toFloat() }
            .layout { measurable, constraints ->
                val height = keyboard.panelSpan + bar
                val placeable = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
                layout(placeable.width, placeable.height) { placeable.place(0, 0) }
            }
            .background(HappyTheme.colors.surface)
            // Nothing under it takes its touches.
            .pointerInput(Unit) { detectTapGestures { } }
            .testTag(StickerPanelTags.PANEL)
            // Clear of the navigation bar, or of the keyboard its search has.
            .layout { measurable, constraints ->
                val foot = bar + if (panel.searching) keyboard.typingTo else 0
                val height = (constraints.maxHeight - foot).coerceAtLeast(0)
                val placeable = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
                layout(placeable.width, constraints.maxHeight) { placeable.place(0, 0) }
            },
    ) { content() }
}
