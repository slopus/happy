@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.slopus.happy.ui.connection

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.plus
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.Alignment
import com.slopus.happy.R
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/**
 * The onboarding chat's page, every server's, as iOS's (Kirill, iOS build 199's review): one column, everything the
 * agent says or offers inline in it, top to bottom, and only the field docked under it.
 *
 * - What the agent offers (options, the looks) is a row of the transcript under its words, on the agent's side: the
 *   same leading edge as its bubbles after the face, the same trailing edge as the person's bubbles. So are the cards.
 *   Once answered it fades where it stood and the answer's bubble takes its place.
 * - A batch of the agent's (its dots, the words they grow into, a card, what it offers) is brought to read from
 *   [AnchorSpec.SHARE] of the way down the visible column, so what it offers sits near the middle; where the batch is
 *   longer than what is left under that, its foot is brought into view instead, its top never above the column's.
 *   The column gets the room under it that this needs, however little is said, and room over its first row
 *   ([SteadyRoom.lead]), so the agent's first dots, and the words they grow into, come in where every batch does.
 * - Nothing jumps: the column is laid out from the top, so what comes in under a row never moves it; the scroll only
 *   ever glides, and only down the transcript (the words going up); the room under the transcript never shrinks, so
 *   nothing that leaves pulls what is above it down. A reader who scrolled is left where they are until the next batch.
 * - A drag never brings the keyboard up: no [androidx.compose.foundation.layout.imeNestedScroll], which on a column laid
 *   out from the top opened it on any drag up at the transcript's foot, field or none, and the column jumped with it
 *   (Steve's recording, 2026-12-20). A drag down puts it away.
 * - The field sits on the floor with the keyboard, the transcript fading out over its top ([fadedEdges], the Cloud
 *   steps' own edge), never cut off under it. With the keyboard the transcript's foot stays where it was on screen.
 */
@Composable
internal fun SteadyChatPage(
    state: OnboardingChatState,
    cards: Map<String, SetupStepCard>,
    look: String,
    draftState: MutableState<String>,
    seen: HashSet<String>,
    room: SteadyRoom,
    onSend: (String) -> Unit,
    onPick: (ChatOption) -> Unit,
    onPickAll: (List<String>) -> Unit,
    onComplete: () -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    canGoBack: Boolean,
    steps: SetupStepHost?,
) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val scroll = rememberScrollState(room.scrolled)
    // Where it is, always: the page a look fades in starts there.
    LaunchedEffect(scroll) { snapshotFlow { scroll.value }.collect { room.scrolled = it } }
    var draft by draftState
    val context = LocalContext.current
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current
    val dismiss = {
        keyboard?.hide()
        focus.clearFocus()
    }
    val dragDismiss = remember(scroll) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y > 0f && scroll.canScrollBackward) dismiss()
                return Offset.Zero
            }
        }
    }
    val rows = chatRows(state, cards)
    if (seen.isEmpty() && rows.isNotEmpty()) rows.mapTo(seen) { it.key }
    val dotted = room.dots
    room.dots = rows.mapNotNullTo(HashSet()) { row -> row.key.takeIf { row is ChatRow.Agent && row.text == null } }
    val density = LocalDensity.current
    val gutter = if (state.avatar != null) SetupStepCardSpec.face + SetupStepCardSpec.faceGap else 0.dp
    // What was offered, kept for its fade where it stood once it is answered.
    val choice = rows.lastOrNull { it is ChatRow.Choice } as ChatRow.Choice?
    var leaving by remember { mutableStateOf<ChatRow.Choice?>(null) }
    var offered by remember { mutableStateOf<ChatRow.Choice?>(null) }
    if (choice != null) {
        offered = choice
        if (leaving?.key == choice.key) leaving = null
    } else if (offered != null) {
        leaving = offered
        offered = null
    }
    leaving?.let { gone -> LaunchedEffect(gone.key) { delay(OnboardingChatSpec.LANE_OUT.toLong() + 40); if (leaving == gone) leaving = null } }
    // The agent's batch: from the first row of its latest turn on.
    val batch = rows.lastOrNull { it is ChatRow.Agent && it.face }?.key ?: rows.firstOrNull()?.key
    LaunchedEffect(scroll) {
        // The person's own drag lets go of the batch until the next one.
        scroll.interactionSource.interactions.collect { if (it is DragInteraction.Start) room.held = room.batch }
    }
    LaunchedEffect(scroll) {
        snapshotFlow { room.anchor }.collectLatest { target ->
            if (target < 0 || room.held == room.batch) return@collectLatest
            if (!room.placed) {
                // The first read: where it reads from, at once.
                room.placed = true
                scroll.scrollTo(target)
            } else if (target > scroll.value) {
                scroll.animateScrollTo(target, spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessLow))
            }
        }
    }
    Box(Modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
            modifier = Modifier.fillMaxSize(),
            maxRate = OnboardingChatSpec.SKY_RATE,
            held = { scroll.isScrollInProgress },
        )
        // The transcript runs up under the status bar and the bar, which are see-through (Steve, 2026-12-20): only the
        // sides and the floor keep out of the system's bars.
        val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        val statusTop = bars.getTop(density)
        Box(Modifier.fillMaxSize().windowInsetsPadding(bars.union(WindowInsets.ime).only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val column = minOf(maxWidth, OnboardingChatSpec.columnMaxWidth) - OnboardingChatSpec.inset * 2
                val bubbleMax = column * OnboardingChatSpec.WIDTH
                val agentMax = minOf(bubbleMax, column - gutter)
                val bar = if (canGoBack) CloudSpec.barHeight else 0.dp
                // Over what is in sight: the status bar and the bar, the transcript passing under them.
                val over = statusTop + with(density) { bar.roundToPx() }
                val viewport = with(density) { maxHeight.roundToPx() } - over
                // The keyboard (or anything) changing the column's height keeps the transcript's foot where it was.
                LaunchedEffect(viewport) {
                    val was = room.viewport
                    room.viewport = viewport
                    if (was > 0 && was != viewport) scroll.dispatchRawDelta((was - viewport).toFloat())
                }
                @Composable fun Choice(row: ChatRow.Choice, live: Boolean) {
                    // On the agent's side: from its bubbles' leading edge to the person's trailing one.
                    ChatAgentSide(gutter) {
                        when (val input = row.input) {
                            is ChatInput.Options -> ChatOptions(input, row.replyTo, ink, live, onPick = { if (live) onPick(it) }, onPickAll = { if (live) onPickAll(it) })
                            is ChatInput.Theme -> ChatThemePicker(
                                looks = input.looks,
                                tried = look,
                                ink = ink,
                                onTry = { if (live) steps?.show(it) },
                                onPick = {
                                    if (live) {
                                        steps?.keep(it)
                                        onPick(ChatOption(it.id, context.getString(R.string.cloud_chat_theme_picked, it.label)))
                                    }
                                },
                            )
                            else -> Unit
                        }
                    }
                }
                @Composable fun Row_(row: ChatRow) {
                    val entering = row.key !in seen
                    SideEffect { seen += row.key }
                    val fades = row !is ChatRow.User && row !is ChatRow.Agent
                    Column_(Modifier.padding(top = row.gap).then(if (fades) Modifier.fadingIn(entering) else Modifier)) {
                        when (row) {
                            is ChatRow.Choice -> Choice(row, live = true)
                            else -> ChatRowContent(
                                row, state, gutter, agentMax, bubbleMax, ink, entering, dotted, room.opened, moving = { scroll.isScrollInProgress },
                                steps = steps, onComplete = onComplete, onRetry = onRetry, after = OnboardingChatSpec.LANE_OUT,
                            )
                        }
                    }
                }
                val ghost = leaving
                val keys = rows.map { it.key } + listOfNotNull(ghost?.let { GHOST })
                val fieldShown = state.textShown
                // Under the transcript: the floor, and the field over it while it shows.
                val under = with(density) { OnboardingChatSpec.floor.roundToPx() } + if (fieldShown) room.field else 0
                Box(
                    Modifier
                        .fillMaxSize()
                        .fadedEdges(scroll, top = false, bottomInset = { if (fieldShown) room.field.toFloat() else 0f })
                        .nestedScroll(dragDismiss)
                        .pointerInput(Unit) { detectTapGestures { dismiss() } }
                        .testTag(OnboardingChatTags.LIST)
                        .verticalScroll(scroll),
                ) {
                    AnchoredTranscript(
                        keys = keys,
                        ghostOf = ghost?.key,
                        batch = batch,
                        room = room,
                        viewport = viewport,
                        over = over,
                        top = with(density) { 8.dp.roundToPx() },
                        under = under,
                    ) {
                        rows.forEach { row -> key(row.key) { Row_(row) } }
                        if (ghost != null) {
                            key(GHOST) {
                                val shown = remember { Animatable(1f) }
                                LaunchedEffect(Unit) { shown.animateTo(0f, tween(OnboardingChatSpec.LANE_OUT)) }
                                Column_(Modifier.padding(top = ghost.gap).graphicsLayer { alpha = shown.value }.clearAndSetSemantics {}) { Choice(ghost, live = false) }
                            }
                        }
                    }
                }
            }
            // The field, on the floor: fades in where it stands when the agent offers words, and out once they're sent.
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
                var asks by remember { mutableStateOf<String?>(null) }
                if (state.textShown) asks = state.placeholder
                AnimatedVisibility(
                    visible = state.textShown,
                    enter = fadeIn(tween(240, delayMillis = 200)),
                    exit = fadeOut(tween(OnboardingChatSpec.LANE_OUT)),
                ) {
                    Column_(Modifier.onSizeChanged { room.field = it.height }.padding(bottom = OnboardingChatSpec.floor)) {
                        TextInput(
                            draft = draft,
                            placeholder = asks ?: stringResource(R.string.cloud_chat_placeholder),
                            ink = ink,
                            onDraft = { draft = it },
                            onSend = {
                                onSend(draft)
                                draft = ""
                            },
                            canSend = state.textShown,
                        )
                    }
                }
            }
        }
        // A shadow over the top, under the status bar and the bar, so they read over whatever passes under them.
        val shade = with(density) { statusTop.toDp() } + (if (canGoBack) CloudSpec.barHeight else 0.dp) + OnboardingChatSpec.shade
        Box(
            Modifier.fillMaxWidth().height(shade).background(
                Brush.verticalGradient(0f to Color.Black.copy(alpha = if (dark) OnboardingChatSpec.SHADE_DARK else OnboardingChatSpec.SHADE_LIGHT), 1f to Color.Transparent),
            ),
        )
        if (canGoBack) {
            // Back on a ground of its own, the agent's bubble's, so it stands out over the transcript.
            Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))) { CloudBar(ink = ink, onBack = onBack, end = null, solid = true) }
        }
    }
}

/** The leaving offer's node, laid where the offer stood. */
private const val GHOST = "choice-leaving"

/** Where a batch reads from: this share of the visible column down from its top. */
internal object AnchorSpec {
    const val SHARE = 0.3f
    /** A batch longer than what is under its anchor keeps at least this much over its top. */
    val margin = 12.dp
}

/** What the steady page keeps across its looks ([ThemeFade]) and passes: the anchor, the room and the hold. */
internal class SteadyRoom {
    /** Where the scroll is to come to for the batch now ([AnchoredTranscript]); -1 for nowhere. */
    var anchor by mutableIntStateOf(-1)
    /** The batch the anchor is for, and the one the person scrolled away from (left where they are). */
    var batch: String? = null
    var held: String? = null
    /** The scroll was put at the first anchor. */
    var placed = false
    /** The transcript's height, which never shrinks, and the width it was for. */
    var height = 0
    /**
     * The room over the first row, so it reads from [AnchorSpec.SHARE] down: measured once for a width, so the keyboard
     * never moves it (iOS's `OnboardingChatLayout.lead`); -1 until measured.
     */
    var lead = -1
    var width = 0
    var viewport = 0
    var scrolled = 0
    /** Each row's top as last laid out. */
    var tops: Map<String, Int> = emptyMap()
    /** The field's block at its full height. */
    var field by mutableIntStateOf(0)
    /** The setup cards seen open, by row: shown whole for good; one over when it first showed is a line ([ChatRowContent]). */
    val opened = HashSet<String>()
    /** The rows that were the agent's dots when last composed: in the other look's page they grow from dots too. */
    var dots: Set<String> = emptySet()
}

/**
 * The rows top to bottom from [top] and the lead over them ([SteadyRoom.lead]), one node each named by [keys] (the leaving offer, [GHOST], placed where
 * [ghostOf] last stood and taking no room). The column is never shorter than it was, than its rows and [under], nor
 * than lets [batch] read from [AnchorSpec.SHARE] down a [viewport]; the scroll target for that is [SteadyRoom.anchor].
 */
@Composable
private fun AnchoredTranscript(
    keys: List<String>,
    ghostOf: String?,
    batch: String?,
    room: SteadyRoom,
    viewport: Int,
    /** The room over what is in sight (the status bar and the bar, see-through over the transcript's top). */
    over: Int,
    top: Int,
    under: Int,
    content: @Composable () -> Unit,
) {
    Layout(content, Modifier.fillMaxWidth()) { measurables, constraints ->
        val placeables = measurables.map { it.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)) }
        if (room.width != constraints.maxWidth) {
            room.width = constraints.maxWidth
            room.height = 0
            room.lead = -1
        }
        if (room.lead < 0 && viewport > 0) room.lead = maxOf(0, (viewport * AnchorSpec.SHARE).roundToInt() - top)
        val tops = HashMap<String, Int>(keys.size)
        var y = over + top + maxOf(0, room.lead)
        placeables.forEachIndexed { index, placeable ->
            val key = keys.getOrNull(index) ?: return@forEachIndexed
            if (key == GHOST) return@forEachIndexed
            tops[key] = y
            y += placeable.height
        }
        val end = y
        // The batch: from its first row's top to the transcript's end, read from its share down the column, its foot
        // brought into view where it is longer than what is under that, its top never above the column's.
        val target = batch?.let(tops::get)?.let { start ->
            val share = (viewport * AnchorSpec.SHARE).roundToInt()
            val foot = end + under - (over + viewport)
            maxOf(0, minOf(maxOf(start - over - share, foot), start - over - AnchorSpec.margin.roundToPx()))
        } ?: -1
        val height = maxOf(room.height, over + viewport, end + under, if (target >= 0) target + over + viewport else 0)
        room.height = height
        val previous = room.tops
        // Kept for what leaves: its fade stands where it last was.
        room.tops = previous + tops
        if (batch != room.batch) {
            room.batch = batch
        }
        room.anchor = target
        layout(constraints.maxWidth, height) {
            placeables.forEachIndexed { index, placeable ->
                val key = keys.getOrNull(index) ?: return@forEachIndexed
                val at = if (key == GHOST) ghostOf?.let { previous[it] ?: tops[it] } else tops[key]
                placeable.place(0, at ?: 0)
            }
        }
    }
}

/** The agent's side of an inline row: [gutter] kept for the face, then the rest of the column. */
@Composable
internal fun ChatAgentSide(gutter: Dp, content: @Composable () -> Unit) {
    if (gutter == 0.dp) return content()
    androidx.compose.foundation.layout.Row(Modifier.fillMaxWidth()) {
        androidx.compose.foundation.layout.Spacer(Modifier.padding(start = gutter))
        Box(Modifier.weight(1f)) { content() }
    }
}
