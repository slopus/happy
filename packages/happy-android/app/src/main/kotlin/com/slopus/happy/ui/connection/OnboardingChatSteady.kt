@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.slopus.happy.ui.connection

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.snapshots.Snapshot
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentHeight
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

/**
 * The onboarding chat's page, every server's, as iOS's (Kirill, iOS build 199's review): one column, everything the
 * agent says or offers inline in it, top to bottom, and only the field docked under it.
 *
 * - What the agent offers (options, the looks) is a row of the transcript under its words, on the agent's side: the
 *   same leading edge as its bubbles after the face, the same trailing edge as the person's bubbles. So are the cards.
 *   Once answered it fades where it stood and the answer's bubble takes its place.
 * - A batch of the agent's (its words, its attachments, a card, what it offers) comes to rest with its top at
 *   [AnchorSpec.SHARE] of the way down the visible transcript, under the bar and over the field's place, so every batch
 *   rests at one line whether it offers the field or not. Where its foot and [AnchorSpec.foot] under it would not be in
 *   sight there, it goes on just far enough, its top never less than [AnchorSpec.margin] from the visible top. The
 *   first message of a chat starts at that line, growing out of the dots before the first read. A chat come back to
 *   opens at its rest: there on its first frame, or, read after the dots, fading in whole where it rests, never
 *   growing or scrolling there ([SteadyRoom.arrivals]).
 * - Nothing jumps: the column is laid out from the top, so what comes in under a row never moves it, and the person's
 *   answer and the dots after it land in room already there. The scroll only ever goes down the transcript, in one
 *   movement with what it is for; the room under it never shrinks. A reader who scrolled is left where they are until
 *   the next batch. An answer to a batch too tall for the room under it takes the scroll on with it, once, only as far
 *   as shows it and the dots to come ([AnchorSpec.foot] under them), the batch's top out of sight or not. The keyboard, a card's state, the look and Complete move nothing but to keep the foot in sight.
 * - A drag never brings the keyboard up: no [androidx.compose.foundation.layout.imeNestedScroll], which on a column laid
 *   out from the top opened it on any drag up at the transcript's foot, field or none, and the column jumped with it
 *   (Steve's recording, 2026-12-20). A drag down puts it away.
 * - The transcript scrolls to the screen's top edge, under the bar's back button and the status bar, and fades out there
 *   (Kirill, 2026-12-21); at rest it reads from under them, and the visible column is what is below them.
 * - The field sits on the floor with the keyboard, the transcript fading out over its top ([fadedEdges], the Cloud
 *   steps' own edge) where there is more of it under, never cut off.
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
    onSkip: (SetupStepCard) -> Unit,
    onComplete: () -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    canGoBack: Boolean,
    /** Back's bar has its room, with Back in it or not yet. */
    keepsBar: Boolean,
    steps: SetupStepHost?,
) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val rows = chatRows(state, cards)
    // The agent's batch: from the first row of its latest turn that says something on. Its dots are not one yet: they
    // stand in the room there is under the person's answer.
    val turns = rows.indices.filter { (rows[it] as? ChatRow.Agent)?.face == true }
    val latest = turns.lastOrNull { (rows[it] as ChatRow.Agent).text != null } ?: 0
    val batch = rows.getOrNull(latest)?.key
    // The person's answer to it, sent or on its way.
    val answer = rows.drop(latest).lastOrNull { it is ChatRow.User }?.key
    // The first read after the dots brought more than a first message: a chat come back to, at rest as it shows.
    val returning = !room.read && state.items.isNotEmpty() && seen.isNotEmpty() && latest > 0
    if (state.items.isNotEmpty()) room.read = true
    if (returning) {
        room.arrive()
        rows.mapTo(seen) { it.key }
    }
    // Another transcript is another scroll: this one's range is the dots', too short for it to open at its rest.
    val scroll = key(room.arrivals) { rememberScrollState(room.scrolled) }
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
    leaving?.let { gone -> LaunchedEffect(gone.key) { delay(OnboardingMotion.LEAVE.toLong() + 40); if (leaving == gone) leaving = null } }
    LaunchedEffect(scroll) {
        // The person's own drag lets go of the batch until the next one.
        scroll.interactionSource.interactions.collect { if (it is DragInteraction.Start) room.held = room.batch }
    }
    LaunchedEffect(scroll) { room.follow(scroll) }
    Box(Modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
            modifier = Modifier.fillMaxSize(),
            maxRate = OnboardingChatSpec.SKY_RATE,
            held = { scroll.isScrollInProgress },
        )
        val insets = WindowInsets.systemBars.union(WindowInsets.displayCutout).union(WindowInsets.ime)
        BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(insets.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))) {
            val whole = maxHeight
            BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(insets.only(WindowInsetsSides.Top))) {
                val column = minOf(maxWidth - OnboardingChatSpec.inset * 2, OnboardingChatSpec.columnMaxWidth)
                val bubbleMax = column * OnboardingChatSpec.WIDTH
                val agentMax = minOf(bubbleMax, column - gutter)
                val bar = if (keepsBar) CloudSpec.barHeight else 0.dp
                // What the transcript scrolls under: the status bar (less what a call's bar took of it) and the chat's own bar.
                val over = whole - maxHeight + bar
                val viewport = with(density) { whole.roundToPx() - over.roundToPx() }
                // As it is with the keyboard away: what the resting line is measured on, so the keyboard never moves it.
                val rest = viewport + insets.getBottom(density) - WindowInsets.systemBars.union(WindowInsets.displayCutout).getBottom(density)
                @Composable fun Choice(row: ChatRow.Choice, live: Boolean) {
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
                    Column_ {
                        when (row) {
                            is ChatRow.Choice -> Box(Modifier.appearing(entering)) { Choice(row, live = true) }
                            else -> ChatRowContent(
                                row, state, gutter, agentMax, bubbleMax, ink, entering, dotted, room.opened, rows.join(rows.indexOf(row)),
                                onRest = { room.growing[row.key] = it },
                                steps = steps, onComplete = onComplete, onRetry = onRetry, after = if (leaving != null) OnboardingMotion.LEAVE else 0, onSkip = onSkip,
                            )
                        }
                    }
                }
                val ghost = leaving
                val keys = rows.map { it.key } + listOfNotNull(ghost?.let { GHOST })
                val fieldShown = state.textShown
                // The field's place at one line: kept whether it shows or not, so every batch rests at one line.
                val place = with(density) { (OnboardingChatSpec.field + OnboardingChatSpec.floor).roundToPx() }
                val under = if (fieldShown) maxOf(room.field, place) else 0
                Box(
                    Modifier
                        .fillMaxWidth()
                        // Up past the insets' padding, to the screen's top edge.
                        .wrapContentHeight(Alignment.Bottom, unbounded = true)
                        .height(whole)
                        .fadedEdges(scroll, bottomInset = { if (fieldShown) room.field.toFloat() else 0f }, more = { room.end > scroll.value + viewport - under })
                        .nestedScroll(dragDismiss)
                        .pointerInput(Unit) { detectTapGestures { dismiss() } }
                        .testTag(OnboardingChatTags.LIST)
                        .verticalScroll(scroll)
                        .padding(top = over),
                ) {
                    key(room.arrivals) {
                        AnchoredTranscript(
                            modifier = Modifier.appearing(remember { returning }, after = 0),
                            keys = keys,
                            ghostOf = ghost?.key,
                            batch = batch,
                            answer = answer,
                            working = oneLine(),
                            gaps = rows.map { it.gap } + listOfNotNull(ghost?.gap),
                            room = room,
                            scroll = scroll,
                            viewport = viewport,
                            rest = rest,
                            place = place,
                            under = under,
                        ) {
                            rows.forEach { row -> key(row.key) { Row_(row) } }
                            if (ghost != null) {
                                key(GHOST) {
                                    val shown = remember { Animatable(1f) }
                                    LaunchedEffect(Unit) { shown.animateTo(0f, OnboardingMotion.leaving()) }
                                    Column_(Modifier.graphicsLayer { alpha = shown.value }.clearAndSetSemantics {}) { Choice(ghost, live = false) }
                                }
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
                    enter = fadeIn(OnboardingMotion.appearing(OnboardingMotion.MOVE)),
                    exit = fadeOut(OnboardingMotion.leaving()),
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
        if (canGoBack) {
            Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))) { CloudBar(ink = ink, onBack = onBack, opaque = true, end = null) }
        }
    }
}

/** The leaving offer's node, laid where the offer stood. */
private const val GHOST = "choice-leaving"

/** Where a batch comes to rest ([SteadyChatPage]). */
internal object AnchorSpec {
    /** Its top, this share of the visible transcript down from its top. */
    const val SHARE = 0.3f
    /** Shown under its foot. */
    val foot = 16.dp
    /** A batch too long for that keeps this much over its top. */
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
    var width = 0
    /** Its rows' foot, without the room under them. */
    var end by mutableIntStateOf(0)
    var viewport = 0
    var scrolled = 0
    /** Each row's top as last laid out. */
    var tops: Map<String, Int> = emptyMap()
    /** How much taller each row will be once it has grown ([growing]). */
    val growing = HashMap<String, Int>()
    /** The field's block at its full height. */
    var field by mutableIntStateOf(0)
    /** The server's items have been read, and how many times a chat come back to has taken the dots' place: a transcript of its own ([arrive]). */
    var read = false
    var arrivals = 0
    /** The setup cards seen open, by row: shown whole for good; one over when it first showed is a line ([ChatRowContent]). */
    val opened = HashSet<String>()
    /** The rows that were the agent's dots when last composed: in the other look's page they grow from dots too. */
    var dots: Set<String> = emptySet()

    /** The dots go and a whole transcript is laid out in their place, as if they had never been: nothing of theirs to grow from or scroll on from. */
    fun arrive() {
        arrivals++
        placed = false
        held = null
        scrolled = 0
        height = 0
        tops = emptyMap()
        growing.clear()
        dots = emptySet()
    }

    /**
     * Takes [scroll] to each new anchor, forward only, in one movement ([OnboardingMotion.SCROLL]). One the keyboard
     * alone moved is kept to at once, frame by frame with the keyboard, or by the movement on its way.
     */
    suspend fun follow(scroll: ScrollState): Unit = coroutineScope {
        var run: Job? = null
        var goal = 0
        var seen = viewport
        snapshotFlow { anchor }.collect { target ->
            val keyboard = seen != viewport
            seen = viewport
            if (target < 0 || !placed || held == batch) return@collect
            when {
                keyboard && run?.isActive == true -> goal = target
                target <= maxOf(scroll.value, if (run?.isActive == true) goal else 0) -> Unit
                keyboard -> scroll.scrollTo(target)
                else -> {
                    run?.cancelAndJoin()
                    goal = target
                    run = launch {
                        scroll.scroll {
                            val from = scroll.value
                            animate(0f, 1f, animationSpec = OnboardingMotion.scrolling()) { way, _ ->
                                val step = from + (goal - from) * way - scroll.value
                                if (step > 0f) scrollBy(step)
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The rows top to bottom, each its gap ([gaps]) under the last, the first at the resting line, one node each named by
 * [keys] (the leaving offer, [GHOST], placed where [ghostOf] last stood and taking no room). The resting line is
 * [AnchorSpec.SHARE] down what is seen with the keyboard away ([rest]) over the field's [place]; what is seen now is
 * [viewport], less [under] for the field. The column is never shorter than it was, nor than lets [batch] rest; where
 * the scroll goes for that is [SteadyRoom.anchor], and the first time it is there before the first frame is drawn.
 */
@Composable
private fun AnchoredTranscript(
    modifier: Modifier,
    keys: List<String>,
    ghostOf: String?,
    batch: String?,
    /** The answer to [batch], and how tall the dots after it are. */
    answer: String?,
    working: Dp,
    gaps: List<Dp>,
    room: SteadyRoom,
    scroll: ScrollState,
    viewport: Int,
    rest: Int,
    place: Int,
    under: Int,
    content: @Composable () -> Unit,
) {
    Layout(content, modifier.fillMaxWidth()) { measurables, constraints ->
        val placeables = measurables.map { it.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)) }
        if (room.width != constraints.maxWidth) {
            room.width = constraints.maxWidth
            room.height = 0
            room.placed = false
        }
        val line = ((rest - place) * AnchorSpec.SHARE).roundToInt()
        val tops = HashMap<String, Int>(keys.size)
        var y = line
        // Where the rows will end once what is growing has grown.
        var settled = 0
        placeables.forEachIndexed { index, placeable ->
            val key = keys.getOrNull(index) ?: return@forEachIndexed
            if (key == GHOST) return@forEachIndexed
            y += gaps[index].roundToPx()
            tops[key] = y
            y += placeable.height
            settled += room.growing[key] ?: 0
        }
        room.end = y
        val end = y + settled + AnchorSpec.foot.roundToPx()
        val rests = batch?.let(tops::get)?.let { start ->
            maxOf(0, minOf(maxOf(start - line, end + under - viewport), start - AnchorSpec.margin.roundToPx()))
        } ?: -1
        // Where the answer and the dots after it are in sight, the dots there yet or not.
        val answered = answer?.let(tops::get)?.let { top ->
            val foot = top + (placeables.getOrNull(keys.indexOf(answer))?.height ?: 0) + OnboardingChatSpec.gapTurn.roundToPx() + working.roundToPx()
            maxOf(foot, y) + AnchorSpec.foot.roundToPx() + under - viewport
        } ?: -1
        val target = if (rests >= 0) maxOf(rests, answered) else rests
        room.height = maxOf(room.height, viewport, end + under, if (target >= 0) target + rest else 0)
        // What was there, kept for what leaves: its fade stands where it last was.
        val previous = room.tops
        room.tops = previous + tops
        // An answer that needs the room is a movement of its own: a hold on its batch, whose foot the person came to, isn't one on it.
        room.batch = if (target > rests) answer else batch
        room.viewport = viewport
        if (!room.placed && viewport > 0 && target >= 0) {
            // The first read, or another width: at rest from the first frame.
            room.placed = true
            room.held = null
            Snapshot.withoutReadObservation { scroll.dispatchRawDelta((target - scroll.value).toFloat()) }
        }
        room.anchor = target
        layout(constraints.maxWidth, room.height) {
            placeables.forEachIndexed { index, placeable ->
                val key = keys.getOrNull(index) ?: return@forEachIndexed
                val at = if (key == GHOST) ghostOf?.let { previous[it] ?: tops[it] } else tops[key]
                placeable.place(0, at ?: 0)
            }
        }
    }
}
