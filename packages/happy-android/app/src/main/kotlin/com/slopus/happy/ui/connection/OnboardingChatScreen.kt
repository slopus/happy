@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import com.slopus.happy.ui.components.hairline
import androidx.compose.foundation.border
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.width
import com.slopus.happy.ui.theme.WithHappyColors
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.slopus.happy.R
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.MarkdownSpan
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.PortraitOnPhone
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first

/** The onboarding chat's numbers, on Happy Cloud's gradient and type ([CloudSpec], [StartSpec]). */
internal object OnboardingChatSpec {
    /** The column: Happy Cloud's, 20 in each side. */
    val columnMaxWidth = CloudSpec.columnMaxWidth
    val inset = 20.dp
    val radius = 22.dp
    val paddingHorizontal = 16.dp
    val paddingVertical = 11.dp
    /** Between two messages of one side, and between sides. */
    val gapRun = 4.dp
    val gapTurn = 14.dp
    /** Between the computer step's message and its scan button under it. */
    val gapButton = 8.dp
    /** Over the computer step's numbered steps in its bubble: a paragraph's own top margin, so they are a paragraph's gap (18) under the agent's words. */
    val gapList = 8.dp
    /** A bubble's share of the column at most. */
    const val WIDTH = 0.86f
    val dot = 7.dp
    /** Around the agent's dots in their bubble. */
    val dotsPadding = 18.dp
    /** The input's capsule, and the send circle inside it. */
    val field = 52.dp
    val send = 40.dp
    val option = 56.dp
    val optionGap = 10.dp
    /** Under the input, and between the transcript's last row and what is under it. */
    val floor = 12.dp
    val text = happyTextStyle(fontSize = 16, lineHeight = 23)
    val option_ = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val caption = happyTextStyle(fontSize = 14, lineHeight = 19)
    /** The agent bubble's surface: nearly opaque, so it stands out on the gradient's palest part. */
    const val BUBBLE_ALPHA = 0.96f
    /** What the lane offered fades out in this long once it is answered; the answer's bubble comes after it. */
    const val LANE_OUT = 140
    /** How far the transcript fades at its top edge, under the bar. */
    val fade = 24.dp
    /** The gradient's frames a second under the transcript's glass, as a list step's. */
    const val SKY_RATE = 30
}

object OnboardingChatTags {
    const val LIST = "onboarding-chat-list"
    const val TYPING = "onboarding-chat-typing"
    const val FIELD = "onboarding-chat-field"
    const val SEND = "onboarding-chat-send"
    const val OPTIONS = "onboarding-chat-options"
    const val COMPLETE = "onboarding-chat-complete"
    const val PROBLEM = "onboarding-chat-problem"
}

/**
 * The onboarding chat of [server] (`chatting`): its model ([OnboardingChatModel])
 * reads it while the page is resumed, keeps the answer on its way in prefs
 * ([PrefsPendingAnswers]), and Complete hands the server, under its real
 * name, to [onCompleted]. Back is [onBack], as system back.
 */
@Composable
internal fun OnboardingChatPage(
    api: OnboardingChatApi,
    server: CloudServer,
    onCompleted: (CloudServer) -> Unit,
    onBack: () -> Unit,
    canGoBack: Boolean,
    /** The setup steps' and the theme input's doing ([SetupStepHost]); null, the cards show with nothing to do them. */
    steps: SetupStepHost? = null,
    /** The chat's first read is on screen, with whose face it has: the page's arrival, told once. */
    onRead: @Composable (ChatAvatar?) -> Unit = {},
) {
    val context = LocalContext.current.applicationContext
    val model = viewModel(key = "onboarding-chat-${server.id}") {
        OnboardingChatModel(api, server.id, PrefsPendingAnswers(context.getSharedPreferences(PrefsPendingAnswers.PREFS, android.content.Context.MODE_PRIVATE)))
    }
    LifecycleResumeEffect(model) {
        model.show()
        onPauseOrDispose { model.hide() }
    }
    // A step's gate turned, as the server said: the chat reads again at once, and its own item for the step comes.
    if (steps != null) LaunchedEffect(model, steps) { steps.eachGateChange(model::gateChanged) }
    val state by model.state.collectAsStateWithLifecycle()
    if (state.items.isNotEmpty()) onRead(state.avatar)
    // The chat's own media is read as the chat is, at its own route.
    val media = remember(api, server.id) { ChatMedia(load = { image -> image.media?.let { api.media(server.id, it) } }) }
    OnboardingChatScreen(
        state = state,
        onSend = model::send,
        onPick = { model.pick(it.id, it.label) },
        onPickAll = model::pickAll,
        media = media,
        onComplete = { model.complete(onCompleted) },
        onRetry = { model.retry(onCompleted) },
        onBack = onBack,
        canGoBack = canGoBack,
        steps = steps,
    )
}

/**
 * The onboarding chat, full screen, as the next step of Happy Cloud's
 * sign-up: the first screen's Grain Gradient behind everything and one
 * column, Happy Cloud's (at most 440, 20 in), growing from the bottom over
 * the input (a short transcript sits on its foot) and fading 24 at its top.
 * No title and no ⋮ (Steve); back, the Cloud steps' round glass control,
 * only where the account has other servers ([canGoBack]), and otherwise
 * system back stays on the chat.
 *
 * Spec: the agent's messages are bubbles at the start, the surface at 96%
 * with a soft shadow and a light hairline ([agentBubble]), its Markdown (paragraphs, bold,
 * italic, links, lists) in 16/23; the person's at the end, filled with the
 * gradient's ink (#14112E, white in the dark) and its words in the other
 * colour. Bubbles are radius 22, padded 16 by 11, at most 86% of the
 * column; 4 apart in a run, 14 between turns.
 *
 * Under the transcript, floating over its foot, is exactly what the chat's
 * input says: none, nothing; text, a 52 glass capsule with its placeholder
 * and a 40 ink circle with ↑ inside its end; options, stacked 56 glass rows
 * (radius 20) 10 apart, each its label in 17 semibold with a chevron.
 * Completable has no input: the steps' primary pill, Complete, at least 280
 * wide and centred, under the last agent message. A problem that needs the
 * person is a glass capsule under it. The answer on its way shows at 70%
 * with the input hidden, and "Reconnecting…" under it after a few failed
 * tries; it goes on by itself.
 *
 * Motion (Steve), all on the system's animator duration scale:
 * - While the agent works its next bubble is there already, three dots
 *   bouncing in turn; its message grows out of that bubble in place (a
 *   spring on the bubble's size), the words fading in.
 * - The person's bubble springs up from the input (from 48 lower and 85%,
 *   its bottom end the origin).
 * - Options and Complete fade and slide in a beat after the message.
 * - The list is laid out from the bottom (reverse), so a growing message or
 *   a new row pushes the older ones up, each sliding to its place
 *   ([animateItem]); the input's own height is the transcript's bottom
 *   padding, animated with it, so the input coming and going slides the
 *   transcript rather than jumping it.
 * - Everything sits over the keyboard's inset frame by frame
 *   ([WindowInsets.ime]).
 * - A downward drag on the transcript takes the keyboard down under the
 *   finger where the transcript has nothing older to show ([imeNestedScroll]),
 *   else puts it away as the drag starts; a tap on it puts it away too.
 *
 * What a server with setup steps adds (docs/onboarding-chat.md), all of it
 * absent from one before them, whose chat is as above:
 * - A face ([ChatAvatar]): a 28 disc beside the first bubble of each of the
 *   agent's turns, 8 from it, every agent row starting 36 in so the bubbles
 *   line up. It is part of the row that types, and comes with a fade once
 *   the transcript rests, so it is never seen anywhere but its place.
 * - The computer's step has no card: its message's bubble holds main's
 *   "Continue on your computer" steps under the agent's words, numbered 1.
 *   2. 3. as that screen draws them ([ComputerStepList]) in the message's
 *   own 16/23, a paragraph's gap (18) under the words, and 8 under the bubble stands that screen's rainbow Scan QR code
 *   pill with a quiet Later ([ComputerStepFoot]), 50 tall, turning in place
 *   into what it waits on and what the step came to.
 * - A setup step's card ([SetupStepCardView]) under the message that offers
 *   it, a run's gap under, for good: it turns into what the step came to in
 *   place, the same size in every state. The server's own item for the step
 *   is never a bubble; what the agent says after it starts a new turn.
 * - Its page is [SteadyChatPage] (Kirill's review of iOS build 199): what the agent offers (options, the looks) is a
 *   row of the transcript under its words, on its side, as the cards are, never a tray at the screen's foot; only the
 *   field is docked, on the floor, where the input takes words (a text input, options or a card with `text_open`, or
 *   a wait on nothing this phone can answer that has stalled), the transcript fading out over its top. Each new batch
 *   of the agent's reads from 30% down the column, with the room under it that takes; the column is laid out from the
 *   top and its room never shrinks, so nothing jumps, and the scroll only glides.
 * - A card first shown for a step already over is one line, what it came to ([SetupStepResultLine]).
 * - The theme input ([ChatThemePicker]) inline where options go: a tap tries a
 *   look, the whole page cross-fading to it in 450 ms; its pill keeps it
 *   ([SetupStepHost.keep]) and answers like an option.
 * - A link in the agent's words opens in the browser.
 */
@Composable
internal fun OnboardingChatScreen(
    state: OnboardingChatState,
    onSend: (String) -> Unit,
    onPick: (ChatOption) -> Unit,
    onComplete: () -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    /** The account has other servers to go back to: a round glass back at the top. Without, there is no way back (Steve). */
    canGoBack: Boolean = false,
    steps: SetupStepHost? = null,
    /** Several options ticked together, by id in the options' order: a `multiple` input's Continue. */
    onPickAll: (List<String>) -> Unit = {},
    /** Where the chat's pictures, recordings and documents are read; null: public addresses only. */
    media: ChatMedia? = null,
) {
    // Every Happy Cloud step holds a phone upright.
    PortraitOnPhone()
    // Steve, 2026-12-17: back only where other servers exist; otherwise system back stays on the chat.
    BackHandler { if (canGoBack) onBack() }
    val draft = rememberSaveable { mutableStateOf("") }
    // Rows there when the transcript first had any don't enter: only what comes while it is watched does.
    val seen = remember { HashSet<String>() }
    val room = remember { ChatRoom() }
    val live by (steps?.live ?: NoSteps.live).collectAsStateWithLifecycle()
    val acts by (steps?.acts ?: NoSteps.acts).collectAsStateWithLifecycle()
    val trouble by (steps?.trouble ?: NoSteps.acts).collectAsStateWithLifecycle()
    val look by (steps?.look ?: NoSteps.look).collectAsStateWithLifecycle()
    val cards = remember(state.items, live, acts, trouble) { setupCards(state.items, live, acts, trouble) }
    val steadyRoom = remember { SteadyRoom() }
    if (steps != null && (cards.isNotEmpty() || state.input is ChatInput.Theme)) LaunchedEffect(steps) { steps.wake() }
    // The AI step offered and still open: the person's own computers are looked on for sign-ins to import, as Desktop does.
    if (steps != null && cards.values.any { it.kind == SetupStepCard.Kind.Inference && it.open }) LaunchedEffect(steps) { steps.lookForSignIns() }
    val chatMedia = media ?: remember { ChatMedia(load = { null }) }
    val pictureLabel = stringResource(R.string.conversation_picture)
    val videoLabel = stringResource(R.string.artifact_video)
    chatMedia.entries = remember(state.items) { chatViewerEntries(state.items, pictureLabel, videoLabel) }
    androidx.compose.runtime.CompositionLocalProvider(LocalChatMedia provides chatMedia) {
        // A look tried or picked: the whole page, as it was, fades to the page in the new look.
        ThemeFade {
            if (state.steady) {
                SteadyChatPage(state, cards, look, draft, seen, steadyRoom, onSend, onPick, onPickAll, onComplete, onRetry, onBack, canGoBack, steps)
            } else {
                ChatPage(state, cards, look, draft, seen, room, onSend, onPick, onPickAll, onComplete, onRetry, onBack, canGoBack, steps)
            }
        }
        // The chat's pictures and recordings whole, and a document in the app's preview, over the page.
        ChatViewerHost(chatMedia)
        ChatDocumentHost(chatMedia)
    }
}

/** What the page before the setup steps knows of its own sizes: one for the chat, so the page a look fades in ([ThemeFade]) starts where the one it fades from stands. */
private class ChatRoom {
    /** The whole input, as it animates: the transcript's bottom padding. */
    var input by mutableIntStateOf(0)
}

/** No host: no step is known, nothing acts, and the look is the system's. */
private object NoSteps {
    val live = kotlinx.coroutines.flow.MutableStateFlow(emptyMap<String, SetupStepLive>())
    val acts = kotlinx.coroutines.flow.MutableStateFlow(false)
    val look = kotlinx.coroutines.flow.MutableStateFlow("system")
}

/**
 * [content] in the theme's colours, cross-fading over 450 ms from what it was in the other
 * base when the theme turns light or dark: the old page keeps its own colours while it goes.
 */
@Composable
private fun ThemeFade(content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val kept = remember { HashMap<Boolean, com.slopus.happy.ui.theme.HappyColors>() }
    kept[colors.dark] = colors
    Crossfade(colors.dark, animationSpec = tween(450), label = "theme") { dark ->
        WithHappyColors(kept[dark] ?: colors, content)
    }
}

/** The page itself, in one look, on a server before the setup steps ([SteadyChatPage] for one with them). */
@Composable
private fun ChatPage(
    state: OnboardingChatState,
    cards: Map<String, SetupStepCard>,
    look: String,
    draftState: androidx.compose.runtime.MutableState<String>,
    seen: HashSet<String>,
    room: ChatRoom,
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
    val list = rememberLazyListState()
    var draft by draftState
    val context = LocalContext.current
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current
    val dismiss = {
        keyboard?.hide()
        focus.clearFocus()
    }
    // A finger moving down over a transcript that still has older messages to show scrolls it and puts the
    // keyboard away as the drag starts; with nothing older, what is left of the drag goes to the keyboard,
    // which follows the finger ([imeNestedScroll], API 30+).
    val dragDismiss = remember(list) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y > 0f && list.canScrollForward) dismiss()
                return Offset.Zero
            }
        }
    }
    val rows = chatRows(state, cards)
    // Newest first, for the list laid out from the bottom.
    val newestFirst = rows.asReversed()
    if (seen.isEmpty() && rows.isNotEmpty()) rows.mapTo(seen) { it.key }
    val density = LocalDensity.current
    val gutter = if (state.avatar != null) SetupStepCardSpec.face + SetupStepCardSpec.faceGap else 0.dp
    // Under the list: the input's own height, which slides the transcript.
    val under = room.input
    Box(Modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
            modifier = Modifier.fillMaxSize(),
            maxRate = OnboardingChatSpec.SKY_RATE,
            held = { list.isScrollInProgress },
        )
        Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).union(WindowInsets.ime))) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val column = minOf(maxWidth, OnboardingChatSpec.columnMaxWidth) - OnboardingChatSpec.inset * 2
                val bubbleMax = column * OnboardingChatSpec.WIDTH
                // The agent's bubbles keep the person's width where the face leaves room for it.
                val agentMax = minOf(bubbleMax, column - gutter)
                // Under the bar, never behind it: the transcript fades out at its top edge, as a Cloud step's words do.
                val bar = if (canGoBack) CloudSpec.barHeight else 0.dp
                LazyColumn(
                    state = list,
                    reverseLayout = true,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(top = bar)
                        .topFade(OnboardingChatSpec.fade)
                        .imeNestedScroll()
                        .nestedScroll(dragDismiss)
                        .pointerInput(Unit) { detectTapGestures { dismiss() } }
                        .testTag(OnboardingChatTags.LIST),
                    contentPadding = PaddingValues(top = 8.dp, bottom = with(density) { under.toDp() } + OnboardingChatSpec.floor),
                ) {
                    // The foot: always the first item, so a new row goes in above it, in view, the older ones sliding up for
                    // it, while a reader scrolled up stays where they are. No scroll call moves the list for a new row.
                    item(key = "foot") { Spacer(Modifier.fillMaxWidth()) }
                    items(newestFirst, key = { it.key }) { row ->
                        val entering = row.key !in seen
                        SideEffect { seen += row.key }
                        Column_(
                            Modifier
                                .animateItem(
                                    // The bubbles bring their own entrances; the rest fade in a beat after the message.
                                    fadeInSpec = if (row is ChatRow.User || row is ChatRow.Agent) null else tween(260, delayMillis = 180),
                                    placementSpec = spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow, visibilityThreshold = IntOffset.VisibilityThreshold),
                                    fadeOutSpec = tween(160),
                                )
                                .padding(top = row.gap),
                        ) {
                            ChatRowContent(row, state, gutter, agentMax, bubbleMax, ink, entering, emptySet(), seen, moving = { false }, steps = steps, onComplete = onComplete, onRetry = onRetry)
                        }
                    }
                }
            }
            // The input floats over the transcript's foot; its height, as it animates, is the transcript's bottom padding.
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { room.input = it.height }) {
                val enter = fadeIn(tween(240, delayMillis = 200)) + slideInVertically(spring(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow)) { it / 3 }
                val exit = fadeOut(tween(140)) + slideOutVertically(tween(180)) { it / 4 }
                val resize = SizeTransform(clip = false) { _, _ -> spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow) }
                AnimatedContent(
                    targetState = state.shownInput.takeUnless { it is ChatInput.Step } ?: ChatInput.None,
                    transitionSpec = {
                        ((if (targetState == ChatInput.None) EnterTransition.None else enter) togetherWith (if (initialState == ChatInput.None) ExitTransition.None else exit)) using resize
                    },
                    contentAlignment = Alignment.BottomCenter,
                    label = "input",
                ) { input ->
                    when (input) {
                        is ChatInput.Text -> Column_(Modifier.padding(bottom = OnboardingChatSpec.floor)) {
                            TextInput(
                                draft = draft,
                                placeholder = input.placeholder ?: stringResource(R.string.cloud_chat_placeholder),
                                ink = ink,
                                onDraft = { draft = it },
                                onSend = {
                                    onSend(draft)
                                    draft = ""
                                },
                            )
                        }
                        is ChatInput.Options -> Column_(Modifier.padding(bottom = OnboardingChatSpec.floor)) {
                            ChatOptions(input, state.awaiting, ink, live = true, onPick = onPick, onPickAll = onPickAll)
                        }
                        is ChatInput.Theme -> Column_(Modifier.padding(bottom = OnboardingChatSpec.floor)) {
                            ChatThemePicker(
                                looks = input.looks,
                                tried = look,
                                ink = ink,
                                onTry = { steps?.show(it) },
                                onPick = {
                                    steps?.keep(it)
                                    onPick(ChatOption(it.id, context.getString(R.string.cloud_chat_theme_picked, it.label)))
                                },
                            )
                        }
                        else -> Spacer(Modifier.fillMaxWidth())
                    }
                }
            }
        }
        // No title and no ⋮ (Steve): only back, and only with somewhere to go back to.
        if (canGoBack) {
            Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))) { CloudBar(ink = ink, onBack = onBack, end = null) }
        }
    }
}

/**
 * One row's content, on either page: the agent's bubble (its face beside the first of a turn, coming in once [moving]
 * is over), a step's card, the person's bubble ([after]: how long it waits, unseen, for what was offered to fade),
 * Complete, a problem or Reconnecting. A card first shown for a step already over is one line, what it came to:
 * never a whole card for something done.
 */
@Composable
internal fun ChatRowContent(
    row: ChatRow,
    state: OnboardingChatState,
    gutter: Dp,
    agentMax: Dp,
    bubbleMax: Dp,
    ink: Color,
    entering: Boolean,
    dotted: Set<String>,
    /** The cards seen open: the rest were over when they first showed. */
    opened: MutableSet<String>,
    moving: () -> Boolean,
    steps: SetupStepHost?,
    onComplete: () -> Unit,
    onRetry: () -> Unit,
    after: Int = 0,
) {
    val context = LocalContext.current
    when (row) {
        is ChatRow.Agent -> AgentSide(state.avatar.takeIf { row.face }, gutter, comes = entering, moving = moving) {
            AgentBubble(
                row.text, agentMax, ink, onLink = { com.slopus.happy.ui.gates.openUrl(context, it) }, fromDots = remember { row.key in dotted },
                // The computer's step: how it is done, in the message itself.
                under = if (row.computer) ({ ComputerStepList(ink) }) else null,
            )
        }
        is ChatRow.Attachments -> AgentSide(null, gutter) { ChatAttachments(row.item, row.attachments, agentMax, ink) }
        is ChatRow.Card -> AgentSide(null, gutter) {
            // Over already when it first showed: one line, what it came to. One seen open stays a card, on either look's page.
            if (row.card.open) opened += row.key
            val compact = row.key !in opened
            when {
                compact -> SetupStepResultLine(row.card, ink)
                // The computer's step has no card: its scan button stands under its message, across the agent's side.
                row.card.kind == SetupStepCard.Kind.Computer -> ComputerStepFoot(row.card, ink, onAction = { steps?.perform(it, row.card) })
                else -> SetupStepCardView(row.card, ink, onAction = { steps?.perform(it, row.card) }, onImport = { steps?.import(it) })
            }
        }
        // Where something was offered it waits for that to fade: never drawn over the options or the field.
        is ChatRow.User -> UserBubble(row.text, bubbleMax, ink, sending = row.sending, entering = entering, after = after)
        ChatRow.Complete -> Box(Modifier.fillMaxWidth().padding(top = 6.dp).rising(entering, delayMillis = 180), contentAlignment = Alignment.Center) {
            RoundButton(
                title = stringResource(R.string.cloud_chat_complete),
                onClick = onComplete,
                modifier = Modifier.widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max).testTag(OnboardingChatTags.COMPLETE),
                loading = state.completing,
            )
        }
        is ChatRow.Problem -> ProblemCapsule(row.problem, ink, onRetry)
        ChatRow.Reconnecting -> Text(
            stringResource(R.string.cloud_chat_reconnecting),
            style = OnboardingChatSpec.caption,
            color = ink.copy(alpha = 0.6f),
            textAlign = TextAlign.End,
            modifier = Modifier.fillMaxWidth(),
        )
        // Drawn by the page that has it inline ([SteadyChatPage]).
        is ChatRow.Choice -> Unit
    }
}

/** Fades in a beat after the message it comes with, when [entering] as it first shows. */
@Composable
internal fun Modifier.fadingIn(entering: Boolean): Modifier {
    val shown = remember { Animatable(if (entering) 0f else 1f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, tween(260, delayMillis = 180)) }
    return graphicsLayer { alpha = shown.value }
}

/** Fades what is drawn to nothing over [height] at the top. */
private fun Modifier.topFade(height: Dp): Modifier = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    drawRect(Brush.verticalGradient(0f to Color.Transparent, height.toPx() / size.height to Color.Black), blendMode = BlendMode.DstIn)
}

/** Rises 16 into place and fades in after [delayMillis], when [entering]. */
@Composable
private fun Modifier.rising(entering: Boolean, delayMillis: Int = 0): Modifier {
    val shown = remember { Animatable(if (entering) 0f else 1f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, tween(320, delayMillis = delayMillis, easing = FastOutSlowInEasing)) }
    return graphicsLayer {
        alpha = shown.value
        translationY = (1f - shown.value) * 16.dp.toPx()
    }
}

/** One centred stretch of Happy Cloud's column. */
@Composable
internal fun Column_(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().then(modifier), contentAlignment = Alignment.TopCenter) {
        Box(Modifier.widthIn(max = OnboardingChatSpec.columnMaxWidth).fillMaxWidth().padding(horizontal = OnboardingChatSpec.inset)) { content() }
    }
}

/**
 * One row of the transcript, with the room over it. The agent's rows are
 * keyed by their turn ("agent-n"), so the bubble that types is the one its
 * message grows in; the person's too ("user-n"), so the answer on its way
 * and the item the server makes of it are one bubble.
 */
internal sealed interface ChatRow {
    val key: String
    val gap: Dp

    /**
     * The agent's [text], or its dots while it works on it; [face]: the first of its turn, with the face beside it;
     * [computer]: it offers the computer's step, whose numbered instructions are in its bubble under its words.
     */
    data class Agent(override val key: String, val text: String?, override val gap: Dp, val face: Boolean = false, val computer: Boolean = false) : ChatRow

    /** A setup step's card, under the message that offers it; the computer's step, its scan button there ([ComputerStepFoot]). */
    data class Card(val card: SetupStepCard) : ChatRow {
        override val key = "card-${card.item}"
        override val gap = if (card.kind == SetupStepCard.Kind.Computer) OnboardingChatSpec.gapButton else OnboardingChatSpec.gapRun
    }

    data class User(override val key: String, val text: String, val sending: Boolean, override val gap: Dp) : ChatRow

    /** An agent item's pictures, recordings, links and files, under its words on its side ([ChatAttachments]). */
    data class Attachments(val item: String, val attachments: List<com.slopus.happy.connection.ChatAttachment>) : ChatRow {
        override val key = "attachments-$item"
        override val gap = OnboardingChatSpec.gapRun
    }

    /** What the agent offers to pick (options, the looks), inline under its words on its side: steady chats only. */
    data class Choice(val input: ChatInput, val replyTo: String?) : ChatRow {
        override val key = "choice-$replyTo"
        override val gap = OnboardingChatSpec.gapButton
    }

    data object Complete : ChatRow {
        override val key = "complete"
        override val gap = OnboardingChatSpec.gapTurn
    }

    data object Reconnecting : ChatRow {
        override val key = "reconnecting"
        override val gap = 6.dp
    }

    data class Problem(val problem: ChatProblem) : ChatRow {
        override val key = "problem"
        override val gap = 10.dp
    }
}

internal fun chatRows(state: OnboardingChatState, cards: Map<String, SetupStepCard> = emptyMap()): List<ChatRow> {
    val rows = ArrayList<ChatRow>()
    var last: ChatRole? = null
    var agents = 0
    var users = 0
    // An agent's turn under way: nothing of the person's, nor a step's own item, since its first message.
    var turn = false
    fun gap(role: ChatRole) = when (last) {
        null -> 0.dp
        role -> OnboardingChatSpec.gapRun
        else -> OnboardingChatSpec.gapTurn
    }.also { last = role }
    /** The agent's next row: the first of a turn has the face, and a turn's gap over it even after the agent's own card. */
    fun agent(text: String?): ChatRow.Agent {
        val first = !turn
        turn = true
        val after = last
        val gap = gap(ChatRole.Agent)
        return ChatRow.Agent("agent-${agents++}", text, if (first && after == ChatRole.Agent) OnboardingChatSpec.gapTurn else gap, face = first)
    }
    for (item in state.items) {
        // The server's own word of a step: its card says it, and the agent's next message is a new turn.
        if (item.role == ChatRole.User && item.step != null) {
            turn = false
            continue
        }
        when (item.role) {
            ChatRole.Agent -> {
                val card = cards[item.id]
                rows += agent(item.text).let { if (card?.kind == SetupStepCard.Kind.Computer) it.copy(computer = true) else it }
                if (item.attachments.isNotEmpty()) rows += ChatRow.Attachments(item.id, item.attachments)
                card?.let { rows += ChatRow.Card(it) }
            }
            ChatRole.User -> {
                turn = false
                rows += ChatRow.User("user-${users++}", item.text, sending = false, gap = gap(ChatRole.User))
            }
        }
    }
    state.pending?.let { pending ->
        rows += ChatRow.User("user-$users", pending.label, sending = true, gap = gap(ChatRole.User))
        if (state.reconnecting) rows += ChatRow.Reconnecting
    }
    if (state.pending != null) turn = false
    // A steady chat offers its options and looks inline, under the agent's words.
    if (state.steady) state.shownChoice.takeIf { it != ChatInput.None }?.let { rows += ChatRow.Choice(it, state.awaiting) }
    if (state.status == ChatStatus.Working && state.problem != ChatProblem.Read) rows += agent(null)
    if (state.status == ChatStatus.Completable && state.pending == null) {
        rows += ChatRow.Complete
        if (state.completing && state.reconnecting) rows += ChatRow.Reconnecting
    }
    state.problem?.let { rows += ChatRow.Problem(it) }
    return rows
}

/** The agent's side of a row: [gutter] kept at the start for the face, which shows there when [face] is given. */
@Composable
private fun AgentSide(face: ChatAvatar?, gutter: Dp, comes: Boolean = false, moving: () -> Boolean = { false }, content: @Composable () -> Unit) {
    if (gutter == 0.dp) return content()
    Row(Modifier.fillMaxWidth()) {
        Box(Modifier.width(gutter).padding(top = SetupStepCardSpec.faceTop)) {
            if (face != null) {
                // A face that comes with its row ([comes]) comes where it stays, with a fade and nothing else: while the
                // transcript is on its way up for what came before it, it waits until that is over.
                val came = remember { comes }
                var there by remember { mutableStateOf(!came) }
                val shown = remember { Animatable(if (came) 0f else 1f) }
                if (came) {
                    LaunchedEffect(Unit) {
                        // What its row's coming sets moving (the transcript bringing its batch into place) starts first.
                        repeat(2) { withFrameNanos {} }
                        snapshotFlow(moving).first { !it }
                        there = true
                        shown.animateTo(1f, tween(250))
                    }
                }
                if (there) ChatFace(face, Modifier.graphicsLayer { alpha = shown.value })
            }
        }
        Box(Modifier.weight(1f)) { content() }
    }
}

/**
 * The agent's bubble: frosted, at the start. With no [text] yet it holds
 * three bouncing dots; when the text comes the bubble springs to its size
 * in place and the words fade in.
 */
@Composable
private fun AgentBubble(said: String?, max: Dp, ink: Color, onLink: ((String) -> Unit)? = null, fromDots: Boolean = false, under: (@Composable () -> Unit)? = null) {
    // [fromDots]: it takes the place of the dots another list showed, so it is those dots first and grows from them.
    var dots by remember { mutableStateOf(fromDots) }
    LaunchedEffect(Unit) { dots = false }
    val text = said.takeUnless { dots }
    val shape = RoundedCornerShape(OnboardingChatSpec.radius)
    val typing = stringResource(R.string.cloud_chat_typing)
    // The words fade in once the bubble has begun to grow; a message there from the start shows at once.
    val words = remember { Animatable(if (text == null) 0f else 1f) }
    LaunchedEffect(text != null) { if (text != null) words.animateTo(1f, tween(300, delayMillis = 40, easing = FastOutSlowInEasing)) }
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Box(
            Modifier
                .widthIn(max = max)
                .agentBubble(shape, ink)
                // The dots' bubble grows to the message's in place: its size springs from one to the other, the
                // words clipped to it while it grows.
                .animateContentSize(spring(dampingRatio = 0.86f, stiffness = Spring.StiffnessMediumLow))
                .then(if (text == null) Modifier.testTag(OnboardingChatTags.TYPING).semantics { contentDescription = typing } else Modifier),
        ) {
            if (text == null) {
                Dots(ink)
            } else {
                Column(Modifier.graphicsLayer { alpha = words.value }.padding(horizontal = OnboardingChatSpec.paddingHorizontal, vertical = OnboardingChatSpec.paddingVertical)) {
                    // The gradient's ink, as every Cloud step's words.
                    WithHappyColors(HappyTheme.colors.copy(text = ink)) { MarkdownView(chatMarkdown(text), onLink = onLink) }
                    // What the message carries under its words (the computer step's numbered instructions), in the same bubble.
                    if (under != null) {
                        Spacer(Modifier.height(OnboardingChatSpec.gapList))
                        under()
                    }
                }
            }
        }
    }
}

/**
 * The agent's bubble ground: the surface nearly opaque with a soft shadow and a
 * light hairline, so it reads as a bubble on the gradient's palest part too
 * (Steve: glass at 72% vanished there).
 */
@Composable
internal fun Modifier.agentBubble(shape: androidx.compose.ui.graphics.Shape, ink: Color): Modifier {
    val colors = HappyTheme.colors
    return shadow(10.dp, shape, clip = false, ambientColor = ink.copy(alpha = 0.10f), spotColor = ink.copy(alpha = 0.16f))
        .clip(shape)
        .background(colors.surface.copy(alpha = OnboardingChatSpec.BUBBLE_ALPHA))
        .border(hairline(), Color.White.copy(alpha = if (colors.dark) 0.10f else 0.8f), shape)
}

/** The person's bubble, filled with the ink at the end; [entering], it springs up from the input, [after] ms on (unseen until then). */
@Composable
private fun UserBubble(text: String, max: Dp, ink: Color, sending: Boolean, entering: Boolean, after: Int = 0) {
    val shape = RoundedCornerShape(OnboardingChatSpec.radius)
    val appear = remember { Animatable(if (entering) 0f else 1f) }
    LaunchedEffect(Unit) {
        if (entering && after > 0) kotlinx.coroutines.delay(after.toLong())
        appear.animateTo(1f, spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow))
    }
    val sent by animateFloatAsState(if (sending) 0.7f else 1f, tween(200), label = "sent")
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
        Box(
            Modifier
                .widthIn(max = max)
                .graphicsLayer {
                    val p = appear.value
                    translationY = (1f - p) * 48.dp.toPx()
                    scaleX = 0.85f + 0.15f * p
                    scaleY = 0.85f + 0.15f * p
                    alpha = (p * 1.5f).coerceIn(0f, 1f) * sent
                    transformOrigin = TransformOrigin(1f, 1f)
                }
                .clip(shape)
                .background(ink)
                .padding(horizontal = OnboardingChatSpec.paddingHorizontal, vertical = OnboardingChatSpec.paddingVertical),
        ) {
            Text(text, style = OnboardingChatSpec.text, color = inverse(ink))
        }
    }
}

/** The dots' bubble, as it is laid out: each of its parts rounded to whole pixels on its own. */
private fun Density.dotsHeight(): Int = OnboardingChatSpec.dot.roundToPx() + OnboardingChatSpec.dotsPadding.roundToPx() * 2

/** How tall the person's bubble is for [text], its words at most [maxWidth] wide with the bubble's padding: as [UserBubble] lays it out. */
private fun Density.userBubbleHeight(measurer: TextMeasurer, style: TextStyle, text: String, maxWidth: Int): Int {
    val inner = (maxWidth - OnboardingChatSpec.paddingHorizontal.roundToPx() * 2).coerceAtLeast(0)
    return measurer.measure(text, style, constraints = Constraints(maxWidth = inner)).size.height + OnboardingChatSpec.paddingVertical.roundToPx() * 2
}

/** What stands on the ink: the gradient's other end. */
private fun inverse(ink: Color): Color = if (ink == StartSpec.darkText) StartSpec.lightText else StartSpec.darkText

/**
 * The Markdown subset the chat draws: paragraphs, bold, italic, links and
 * lists. Anything else reads as its words: a heading as a paragraph, code
 * as plain text, a quote as its blocks.
 */
internal fun chatMarkdown(text: String): List<MarkdownBlock> = parseMarkdown(text).flatMap(::chatBlocks)

private fun chatBlocks(block: MarkdownBlock): List<MarkdownBlock> = when (block) {
    is MarkdownBlock.Text, is MarkdownBlock.BulletList, is MarkdownBlock.NumberedList -> listOf(block)
    is MarkdownBlock.Header -> listOf(MarkdownBlock.Text(block.content))
    is MarkdownBlock.CodeBlock -> listOf(MarkdownBlock.Text(listOf(MarkdownSpan(emptySet(), block.content))))
    is MarkdownBlock.Quote -> block.blocks.flatMap(::chatBlocks)
    is MarkdownBlock.Options -> listOf(MarkdownBlock.BulletList(block.items.map { MarkdownBlock.ListItem(0, listOf(MarkdownSpan(emptySet(), it))) }))
    is MarkdownBlock.Buttons -> listOf(MarkdownBlock.Text(block.links))
    is MarkdownBlock.Image -> listOf(MarkdownBlock.Text(listOf(MarkdownSpan(emptySet(), block.alt, block.url))))
    is MarkdownBlock.Table, is MarkdownBlock.Mermaid, MarkdownBlock.HorizontalRule -> emptyList()
}

/** The agent at work: three dots bouncing in turn (still, faded, with reduced motion). */
@Composable
private fun Dots(ink: Color) {
    val still = rememberReduceMotion()
    val transition = rememberInfiniteTransition(label = "typing")
    Row(Modifier.padding(OnboardingChatSpec.dotsPadding), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        repeat(3) { index ->
            val lift by transition.animateFloat(
                initialValue = 0f,
                targetValue = 0f,
                animationSpec = infiniteRepeatable(
                    keyframes {
                        durationMillis = 1200
                        0f at 0
                        -5f at 200 using FastOutSlowInEasing
                        0f at 420 using FastOutSlowInEasing
                        0f at 1200
                    },
                    initialStartOffset = StartOffset(index * 150),
                ),
                label = "dot$index",
            )
            Box(
                Modifier
                    .size(OnboardingChatSpec.dot)
                    .graphicsLayer { translationY = if (still) 0f else lift.dp.toPx() }
                    .clip(CircleShape)
                    .background(ink.copy(alpha = if (still) 0.5f else 0.35f + 0.5f * (-lift / 5f))),
            )
        }
    }
}

/** The text input: a glass capsule holding the field and, at its end, the ink's send circle. */
@Composable
internal fun TextInput(draft: String, placeholder: String, ink: Color, onDraft: (String) -> Unit, onSend: () -> Unit, canSend: Boolean = true) {
    val ready = draft.isNotBlank() && canSend
    val label = stringResource(R.string.cloud_chat_send)
    Row(
        Modifier.fillMaxWidth().heightIn(min = OnboardingChatSpec.field).glass(RoundedCornerShape(OnboardingChatSpec.field / 2)).padding(start = 20.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicTextField(
            value = draft,
            onValueChange = onDraft,
            textStyle = OnboardingChatSpec.text.copy(color = ink),
            cursorBrush = SolidColor(ink),
            maxLines = 5,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.weight(1f).padding(vertical = 14.dp).testTag(OnboardingChatTags.FIELD),
            decorationBox = { field ->
                Box {
                    if (draft.isEmpty()) Text(placeholder, style = OnboardingChatSpec.text, color = ink.copy(alpha = 0.5f))
                    field()
                }
            },
        )
        Spacer(Modifier.size(8.dp))
        Box(
            Modifier
                .size(OnboardingChatSpec.send)
                .clip(CircleShape)
                .background(if (ready) ink else ink.copy(alpha = 0.12f))
                .clickable(enabled = ready, role = Role.Button, onClick = onSend)
                .semantics { contentDescription = label }
                .testTag(OnboardingChatTags.SEND),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Ionicon.ArrowUp, 20.dp, if (ready) inverse(ink) else ink.copy(alpha = 0.4f))
        }
    }
}

/**
 * One option: a Cloud step's glass row, its label and a chevron. With several to pick ([ticked] not null) a circle
 * in the chevron's place, filled in the ink with a check while ticked, and a tap ticks or unticks it.
 */
@Composable
internal fun OptionRow(label: String, ink: Color, enabled: Boolean = true, ticked: Boolean? = null, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = OnboardingChatSpec.option)
            .glass(RoundedCornerShape(CloudSpec.rowRadius))
            .then(
                if (ticked == null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                else Modifier.toggleable(value = ticked, enabled = enabled, role = Role.Checkbox) { onClick() },
            )
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = OnboardingChatSpec.option_, color = ink, modifier = Modifier.weight(1f))
        when (ticked) {
            null -> Icon(Ionicon.ChevronForward, 18.dp, ink.copy(alpha = 0.45f))
            true -> Box(Modifier.size(ChatMediaSpec.tick).clip(CircleShape).background(ink), contentAlignment = Alignment.Center) { Icon(Ionicon.Checkmark, 14.dp, inverse(ink)) }
            false -> Box(Modifier.size(ChatMediaSpec.tick).border(1.5.dp, ink.copy(alpha = 0.35f), CircleShape))
        }
    }
}

/** What went wrong for good, in a glass capsule; where trying again can help, the whole capsule tries again. */
@Composable
private fun ProblemCapsule(problem: ChatProblem, ink: Color, onRetry: () -> Unit) {
    val words = stringResource(
        when (problem) {
            ChatProblem.Read -> R.string.cloud_chat_read_failed
            ChatProblem.Complete -> R.string.cloud_chat_complete_failed
            ChatProblem.Limited -> R.string.cloud_chat_limited
            ChatProblem.Invalid -> R.string.cloud_chat_invalid
            ChatProblem.Gone -> R.string.cloud_chat_gone
            ChatProblem.TooLong -> R.string.cloud_chat_too_long
        },
    )
    val retries = problem == ChatProblem.Read || problem == ChatProblem.Complete
    Box(Modifier.fillMaxWidth().testTag(OnboardingChatTags.PROBLEM), contentAlignment = Alignment.Center) {
        Row(
            Modifier
                .glass(RoundedCornerShape(percent = 50))
                .then(if (retries) Modifier.clickable(role = Role.Button, onClick = onRetry) else Modifier)
                .padding(horizontal = 14.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Ionicon.AlertCircleOutline, 18.dp, HappyTheme.colors.textDestructive)
            Text(words, style = OnboardingChatSpec.caption, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA))
            if (retries) {
                Text(stringResource(R.string.team_server_try_again), style = OnboardingChatSpec.caption.copy(fontWeight = FontWeight.SemiBold), color = ink)
            }
        }
    }
}
