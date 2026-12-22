package com.slopus.happy.ui.automata

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.automata.AutomatonCanvasSource
import com.slopus.happy.automata.AutomatonLookup
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.TranscriptDisplay
import com.slopus.happy.genui.GenUiColors
import com.slopus.happy.genui.Tone
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay

/**
 * What an automaton's chat adds to the conversation screen: its toggle
 * between Chat and Canvas at the bar's end, and its canvas in the
 * transcript's place while shown, full-bleed under the glass bar with no
 * composer. [view] is where the canvas is seen from, kept across switches.
 */
@Immutable
class AutomatonPane(
    val automaton: AutomatonInfo,
    val source: AutomatonCanvasSource,
    val view: CanvasView,
    val canvasShown: Boolean,
    val onShowCanvas: (Boolean) -> Unit,
    val actions: CanvasActions,
) {
    val sign: AutomatonSign get() = AutomatonSign.of(automaton)

    /**
     * Shows the canvas, or the chat. Onto the canvas, it glides to the
     * first widget waiting on the person, if any.
     */
    fun show(canvas: Boolean) {
        if (canvas == canvasShown) return
        if (canvas) source.canvas.value.needingInput.firstOrNull()?.let { view.focus = it.rect }
        onShowCanvas(canvas)
    }
}

object AutomatonToggleSpec {
    val segment = 36.dp
    val height = 32.dp
    val inset = 2.dp
    val glyph = 18.dp
    val dot = 8.dp
}

object AutomatonToggleTags {
    const val TOGGLE = "automaton.toggle"
    const val CHAT = "automaton.toggle.chat"
    const val CANVAS = "automaton.toggle.canvas"
    const val NEEDS_INPUT = "automaton.toggle.needsInput"
}

/**
 * Chat or Canvas, two glyphs in one capsule whose thumb slides to the one
 * shown. While the chat shows, a dot on Canvas says a widget waits on the
 * person.
 */
@Composable
fun AutomatonToggle(pane: AutomatonPane) {
    val colors = HappyTheme.colors
    val shared = if (colors.dark) GenUiColors.Dark else GenUiColors.Light
    val canvas by pane.source.canvas.collectAsStateWithLifecycle()
    val needsInput = !pane.canvasShown && canvas.needingInput.isNotEmpty()
    val thumb by animateDpAsState(
        if (pane.canvasShown) AutomatonToggleSpec.segment - AutomatonToggleSpec.inset else 0.dp,
        spring(dampingRatio = 0.8f, stiffness = 500f),
        label = "automaton.toggle.thumb",
    )
    val chatInk by animateColorAsState(if (pane.canvasShown) colors.textSecondary else colors.text, tween(200), label = "automaton.toggle.chat")
    val canvasInk by animateColorAsState(if (pane.canvasShown) colors.text else colors.textSecondary, tween(200), label = "automaton.toggle.canvas")
    val shape = RoundedCornerShape(50)
    Box(
        Modifier
            .padding(horizontal = 8.dp)
            .clip(shape)
            .background(colors.surfaceHighest.copy(alpha = 0.7f))
            .border(0.5.dp, colors.divider, shape)
            .padding(AutomatonToggleSpec.inset)
            .testTag(AutomatonToggleTags.TOGGLE),
    ) {
        Box(
            Modifier
                .offset(x = thumb)
                .size(AutomatonToggleSpec.segment - AutomatonToggleSpec.inset, AutomatonToggleSpec.height - AutomatonToggleSpec.inset * 2)
                .clip(shape)
                .background(colors.surface),
        )
        Row(Modifier.selectableGroup()) {
            Segment(Ionicon.ChatbubbleEllipsesOutline, stringResource(R.string.automaton_show_chat), chatInk, !pane.canvasShown, AutomatonToggleTags.CHAT) { pane.show(false) }
            Box {
                Segment(Ionicon.AppsOutline, stringResource(R.string.automaton_show_canvas), canvasInk, pane.canvasShown, AutomatonToggleTags.CANVAS) { pane.show(true) }
                if (needsInput) {
                    val waiting = stringResource(R.string.automaton_needs_input)
                    Box(
                        Modifier
                            .align(Alignment.TopEnd)
                            .padding(top = 3.dp, end = 5.dp)
                            .size(AutomatonToggleSpec.dot)
                            .clip(CircleShape)
                            .background(shared.ink(Tone.Accent))
                            .border(1.5.dp, colors.surface, CircleShape)
                            .semantics { contentDescription = waiting }
                            .testTag(AutomatonToggleTags.NEEDS_INPUT),
                    )
                }
            }
        }
    }
}

@Composable
private fun Segment(icon: Ionicon, label: String, ink: androidx.compose.ui.graphics.Color, selected: Boolean, tag: String, onClick: () -> Unit) {
    Box(
        Modifier
            .size(AutomatonToggleSpec.segment - AutomatonToggleSpec.inset, AutomatonToggleSpec.height - AutomatonToggleSpec.inset * 2)
            .clip(RoundedCornerShape(50))
            .selectable(selected, role = Role.Tab, onClick = onClick)
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, AutomatonToggleSpec.glyph, ink, contentDescription = label)
    }
}

object AutomatonPaneSpec {
    /** Chat to Canvas and back. */
    const val REVEAL_MILLIS = 380
    /** How far the chat shrinks as the canvas covers it. */
    const val CHAT_RECEDE = 0.04f
    /** How much smaller the canvas starts as it grows in. */
    const val CANVAS_GROW = 0.06f
}

/** How far the canvas has grown over the chat, 0 to 1, read as it is drawn; the keyboard goes as it starts. */
@Composable
internal fun rememberCanvasReveal(shown: Boolean): State<Float> {
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(shown) { if (shown) keyboard?.hide() }
    return animateFloatAsState(if (shown) 1f else 0f, if (rememberReduceMotion()) snap() else tween(AutomatonPaneSpec.REVEAL_MILLIS, easing = FastOutSlowInEasing), label = "automaton.reveal")
}

/** The chat as the canvas covers it. */
internal fun Modifier.recedes(reveal: State<Float>): Modifier = graphicsLayer {
    alpha = 1f - reveal.value
    scaleX = 1f - AutomatonPaneSpec.CHAT_RECEDE * reveal.value
    scaleY = scaleX
}

/** The canvas as it grows in. */
internal fun Modifier.revealed(reveal: State<Float>): Modifier = graphicsLayer {
    alpha = reveal.value
    scaleX = 1f - AutomatonPaneSpec.CANVAS_GROW * (1f - reveal.value)
    scaleY = scaleX
}

/** The pane's canvas, read while it shows ([AutomatonCanvasView]). */
@Composable
fun AutomatonCanvasPane(pane: AutomatonPane, log: List<com.slopus.happy.conversation.AutomatonLogLine>, top: androidx.compose.ui.unit.Dp, modifier: Modifier = Modifier) {
    val state by pane.source.canvas.collectAsStateWithLifecycle()
    AutomatonCanvasView(pane.automaton, state, pane.source, log, pane.view, top, pane.actions, modifier)
}

/**
 * What the conversation screen makes of its agent ([AutomatonLookup]): [pane] for an automaton's chat, and
 * [deciding] until it is known, its transcript built that way included, so an automaton's never shows first as an
 * ordinary agent's.
 */
@Immutable
internal class AutomatonChat(val pane: AutomatonPane?, val deciding: Boolean) {
    companion object {
        /** The longest a chat waits to be told apart; past it, with nothing heard, it is an ordinary one. */
        const val PATIENCE_MILLIS = 8_000L

        /**
         * Whether the screen still waits. Only for an answer that can come: without a [network], after a [failed]
         * read of the chat, or once [patience] ran out, an unknown chat shows as an ordinary one.
         */
        fun deciding(lookup: AutomatonLookup, display: TranscriptDisplay, network: Boolean, failed: Boolean, patience: Boolean): Boolean = when (lookup) {
            AutomatonLookup.None -> false
            is AutomatonLookup.Found -> display != TranscriptDisplay.AutomatonReplies
            AutomatonLookup.Unread -> network && !failed && !patience
        }
    }
}

/** [conversation] as its agent says it is shown; [exists] is false for new work, which is never an automaton's. */
@Composable
internal fun rememberAutomatonChat(
    session: AgentSession,
    conversation: Conversation,
    state: ConversationState,
    exists: Boolean,
    network: Boolean,
    onOpenWeb: (String) -> Unit,
): AutomatonChat {
    val told by remember(session, conversation) { session.automatonLookup(conversation.agentId) }
        .collectAsStateWithLifecycle(remember(session, conversation) { session.automatonLookupNow(conversation.agentId) })
    // One that was an automaton's stays one here though it leaves the list (hidden from the reader): never the agent behind it.
    val held = remember(conversation) { arrayOfNulls<AutomatonLookup.Found>(1) }
    (told as? AutomatonLookup.Found)?.let { held[0] = it }
    val lookup = held[0] ?: if (exists && state.agent?.isSubagent != true) told else AutomatonLookup.None
    var patience by remember(conversation) { mutableStateOf(false) }
    if (lookup == AutomatonLookup.Unread) LaunchedEffect(conversation) {
        delay(AutomatonChat.PATIENCE_MILLIS)
        patience = true
    }
    val deciding = AutomatonChat.deciding(lookup, state.display, network, state.error != null, patience)
    val automaton = (lookup as? AutomatonLookup.Found)?.automaton ?: return remember(deciding) { AutomatonChat(null, deciding) }
    LaunchedEffect(conversation) { conversation.setDisplay(TranscriptDisplay.AutomatonReplies) }
    LaunchedEffect(conversation, automaton.replyPendingSince, automaton.version) { conversation.setReplyPending(automaton.replyPendingSince, automaton.version) }
    val source = remember(session, automaton.id) { session.automatonCanvas(automaton.id) }
    StartedEffect(source) { source.follow() }
    val scope = rememberCoroutineScope()
    val view = remember(automaton.id) { CanvasView(scope) }
    var canvasShown by rememberSaveable(automaton.id) { mutableStateOf(false) }
    val openWeb by rememberUpdatedState(onOpenWeb)
    val actions = remember(conversation) {
        CanvasActions(onMessage = { words -> conversation.send(words) }, onOpenWeb = { url -> openWeb(url) }, onAnswered = conversation::awaitReply)
    }
    return remember(automaton, source, view, canvasShown, actions, deciding) {
        AutomatonChat(AutomatonPane(automaton, source, view, canvasShown, { canvasShown = it }, actions), deciding)
    }
}
