package com.slopus.happy.ui.stickers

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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.components.PageBackHandler
import com.slopus.happy.ui.conversation.KeyboardLift
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

object ComposerPanelSpec {
    /** Where no keyboard was seen yet, a common one's height over the navigation bar. */
    val height = 290.dp
    /** It never takes more of the window than this: a phone on its side keeps its composer. */
    const val SHARE = 0.55f
    /** While its search is typed in, what shows of it over the keyboard, where the window has the room. */
    val searching = 230.dp
    val searchingLeast = 100.dp
    /** Kept over a panel being searched: the bar, one line of the composer. */
    val clear = 150.dp
    /** How long a keyboard asked for has to come before the panel goes without one (a hardware keyboard). */
    const val KEYBOARD_MS = 600L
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

    /** Bumped as the keyboard is asked for in the panel's place. */
    internal var typeAsks by mutableIntStateOf(0)
        private set

    internal var field: PanelField? = null

    fun open() {
        open = true
    }

    fun close() {
        open = false
        searching = false
    }

    /** Back to the keyboard: the panel stays under it until it is up. */
    fun type() {
        searching = false
        typeAsks++
        field?.type()
    }
}

@Composable
fun rememberComposerPanel(keyboard: KeyboardLift): ComposerPanel = remember(keyboard) { ComposerPanel(keyboard) }

/**
 * Where [panel] stands: at the foot of the page over the dock, on the
 * surface, over the navigation bar, as high as the keyboard was
 * ([ComposerPanelSpec.height] before one was seen; at most 55% of the
 * window). It rises and falls on the keyboard's own motion, only drawn on
 * the way; opened from the keyboard it is there at once as the keyboard
 * leaves it uncovered. The composer's field taking the keyboard closes it
 * under the keyboard; Back closes it. While its own search has the
 * keyboard it stands over it. No longer [offered] (the server's owners
 * turned stickers off), it closes as Back closes it, its search's keyboard
 * with it.
 */
@Composable
internal fun BoxScope.ComposerPanelHost(panel: ComposerPanel, offered: Boolean, content: @Composable () -> Unit) {
    val keyboard = panel.keyboard
    val density = LocalDensity.current
    val window = LocalWindowInfo.current.containerSize.height
    val bar = WindowInsets.navigationBars.getBottom(density)
    val soft = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current
    LaunchedEffect(panel, offered) {
        if (offered || !panel.open) return@LaunchedEffect
        if (panel.searching) {
            focus.clearFocus()
            soft?.hide()
        }
        panel.close()
    }
    DisposableEffect(panel) {
        onDispose {
            panel.close()
            keyboard.setPanel(0)
        }
    }
    LaunchedEffect(panel, panel.open, window, density) {
        fun height(): Int {
            val most = (window * ComposerPanelSpec.SHARE).toInt()
            return (keyboard.reserve.takeIf { it > 0 } ?: with(density) { ComposerPanelSpec.height.roundToPx() }).coerceAtMost(most)
        }
        fun over(typing: Int): Int = with(density) {
            val room = window - bar - typing - ComposerPanelSpec.clear.roundToPx()
            typing + room.coerceIn(ComposerPanelSpec.searchingLeast.roundToPx(), ComposerPanelSpec.searching.roundToPx())
        }
        if (panel.open) {
            if (keyboard.typingTo > 0) {
                // Under the keyboard at its height already, so its leaving moves nothing.
                keyboard.setPanel(keyboard.typingTo)
                soft?.hide()
                withTimeoutOrNull(ComposerPanelSpec.KEYBOARD_MS) { snapshotFlow { keyboard.typingTo }.first { it == 0 } }
            }
            snapshotFlow { keyboard.typingTo to panel.searching }.distinctUntilChanged().collectLatest { (typing, searching) ->
                when {
                    typing > 0 && !searching -> panel.close()
                    typing > 0 -> keyboard.movePanel(over(typing))
                    else -> keyboard.movePanel(height())
                }
            }
        } else if (keyboard.panel > 0) {
            if (keyboard.typingTo > 0) withTimeoutOrNull(ComposerPanelSpec.KEYBOARD_MS) { snapshotFlow { keyboard.typingRests }.first { it } }
            keyboard.movePanel(0)
        }
    }
    LaunchedEffect(panel, panel.typeAsks) {
        if (panel.typeAsks == 0) return@LaunchedEffect
        delay(ComposerPanelSpec.KEYBOARD_MS)
        if (keyboard.typingTo == 0) panel.close()
    }
    val shown by remember(panel) { derivedStateOf { panel.open || keyboard.panel > 0 } }
    if (!shown) return
    PageBackHandler(panel.open) { panel.close() }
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
