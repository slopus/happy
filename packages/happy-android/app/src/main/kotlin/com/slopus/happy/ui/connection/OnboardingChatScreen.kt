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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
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
    /** A bubble's share of the column at most. */
    const val WIDTH = 0.86f
    val dot = 7.dp
    /** The input's capsule, and the send circle inside it. */
    val field = 52.dp
    val send = 40.dp
    val option = 56.dp
    val optionGap = 10.dp
    val text = happyTextStyle(fontSize = 16, lineHeight = 23)
    val option_ = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val caption = happyTextStyle(fontSize = 14, lineHeight = 19)
    /** The agent bubble's surface: nearly opaque, so it stands out on the gradient's palest part. */
    const val BUBBLE_ALPHA = 0.96f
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
    val state by model.state.collectAsStateWithLifecycle()
    if (state.items.isNotEmpty()) onRead(state.avatar)
    OnboardingChatScreen(
        state = state,
        onSend = model::send,
        onPick = { model.pick(it.id, it.label) },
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
 *   line up. It is part of the row that types, so it never moves.
 * - A setup step's card ([SetupStepCardView]) under the message that offers
 *   it, a run's gap under, for good: it turns into what the step came to in
 *   place, the same size in every state. The server's own item for the step
 *   is never a bubble; what the agent says after it starts a new turn.
 * - Open text (`text_open`): the field stays from the agent's first message
 *   on, options and looks stacked over it, so a question can be typed at
 *   any time; while an answer is on its way only Send dims. The transcript
 *   keeps its reach while that answer goes, so a tapped option turns into
 *   its bubble with nothing else moving, and eases to the next input's.
 * - The theme input ([ChatThemePicker]) where the options go: a tap tries a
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
) {
    // Every Happy Cloud step holds a phone upright.
    PortraitOnPhone()
    // Steve, 2026-12-17: back only where other servers exist; otherwise system back stays on the chat.
    BackHandler { if (canGoBack) onBack() }
    val draft = rememberSaveable { mutableStateOf("") }
    // Rows there when the transcript first had any don't enter: only what comes while it is watched does.
    val seen = remember { HashSet<String>() }
    val live by (steps?.live ?: NoSteps.live).collectAsStateWithLifecycle()
    val acts by (steps?.acts ?: NoSteps.acts).collectAsStateWithLifecycle()
    val look by (steps?.look ?: NoSteps.look).collectAsStateWithLifecycle()
    val cards = remember(state.items, live, acts) { setupCards(state.items, live, acts) }
    if (steps != null && (cards.isNotEmpty() || state.input is ChatInput.Theme)) LaunchedEffect(steps) { steps.wake() }
    // A look tried or picked: the whole page, as it was, fades to the page in the new look.
    ThemeFade {
        ChatPage(state, cards, look, draft, seen, onSend, onPick, onComplete, onRetry, onBack, canGoBack, steps)
    }
}

/** The transcript's reach held over an answer ([ChatPage]): plain, as composing reads and writes it in order. */
private class ChatHold {
    var held = false
    var eases = false
    /** The reach when the hold began, and the rows there were then. */
    var base = 0
    var known: Set<Any> = emptySet()
    /** As last composed. */
    var reach = 0
    var keys: Set<Any> = emptySet()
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

/** The page itself, in one look. */
@Composable
private fun ChatPage(
    state: OnboardingChatState,
    cards: Map<String, SetupStepCard>,
    look: String,
    draftState: androidx.compose.runtime.MutableState<String>,
    seen: HashSet<String>,
    onSend: (String) -> Unit,
    onPick: (ChatOption) -> Unit,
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
    var inputHeight by remember { mutableIntStateOf(0) }
    // Every agent row starts a face and its gap in, once the chat has a face.
    val gutter = if (state.avatar != null) SetupStepCardSpec.face + SetupStepCardSpec.faceGap else 0.dp
    // Open text: while an answer goes and the agent works on it, the transcript keeps the reach the input had, less
    // what has come since, so the option tapped turns into its bubble and the agent's words grow under it in the
    // room the options left, with nothing above them moving; it eases to the next input's reach once that shows.
    val holds = state.textOpen && (state.pending != null || state.status == ChatStatus.Working)
    val hold = remember { ChatHold() }
    if (holds && !hold.held) {
        hold.base = hold.reach
        hold.known = hold.keys
    }
    if (!holds && hold.held) hold.eases = true
    hold.held = holds
    // Read only while it holds: the rows that came since, as the list last laid them out.
    val since = if (holds) list.layoutInfo.visibleItemsInfo.sumOf { row -> if (row.key != "foot" && row.key !in hold.known) row.size else 0 } else 0
    val reach = if (holds) maxOf(inputHeight, hold.base - since) else inputHeight
    hold.reach = reach
    hold.keys = rows.mapTo(HashSet()) { it.key }
    val foot = remember { Animatable(reach.toFloat()) }
    LaunchedEffect(reach) {
        if (hold.eases) {
            foot.animateTo(reach.toFloat(), spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow))
            hold.eases = false
        } else {
            foot.snapTo(reach.toFloat())
        }
    }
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
                LazyColumn(
                    state = list,
                    reverseLayout = true,
                    // Under the bar, never behind it: the transcript fades out at its top edge, as a Cloud step's words do.
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(top = if (canGoBack) CloudSpec.barHeight else 0.dp)
                        .topFade(OnboardingChatSpec.fade)
                        .imeNestedScroll()
                        .nestedScroll(dragDismiss)
                        .pointerInput(Unit) { detectTapGestures { dismiss() } }
                        .testTag(OnboardingChatTags.LIST),
                    contentPadding = PaddingValues(top = 8.dp, bottom = with(density) { foot.value.toDp() } + 12.dp),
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
                            when (row) {
                                is ChatRow.Agent -> AgentSide(state.avatar.takeIf { row.face }, gutter) {
                                    AgentBubble(row.text, agentMax, ink, onLink = { com.slopus.happy.ui.gates.openUrl(context, it) })
                                }
                                is ChatRow.Card -> AgentSide(null, gutter) {
                                    SetupStepCardView(row.card, ink, onAction = { steps?.perform(it, row.card) })
                                }
                                is ChatRow.User -> UserBubble(row.text, bubbleMax, ink, sending = row.sending, entering = entering)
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
                            }
                        }
                    }
                }
            }
            // The input floats over the transcript's foot; its height, as it animates, is the transcript's bottom padding.
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { inputHeight = it.height }) {
                val enter = fadeIn(tween(240, delayMillis = 200)) + slideInVertically(spring(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow)) { it / 3 }
                val exit = fadeOut(tween(140)) + slideOutVertically(tween(180)) { it / 4 }
                val resize = SizeTransform(clip = false) { _, _ -> spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow) }
                val send = {
                    onSend(draft)
                    draft = ""
                }
                @Composable fun Choice(input: ChatInput, bottom: Dp) {
                    when (input) {
                        is ChatInput.Options -> Column_(Modifier.padding(bottom = bottom)) {
                            Column(Modifier.fillMaxWidth().testTag(OnboardingChatTags.OPTIONS), verticalArrangement = Arrangement.spacedBy(OnboardingChatSpec.optionGap)) {
                                input.options.forEach { option -> OptionRow(option.label, ink) { onPick(option) } }
                            }
                        }
                        is ChatInput.Theme -> Column_(Modifier.padding(bottom = bottom)) {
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
                if (state.textOpen) {
                    // Open text: the field stays, and what is offered stacks over it.
                    Column(Modifier.fillMaxWidth()) {
                        AnimatedContent(
                            targetState = state.shownChoice,
                            transitionSpec = {
                                ((if (targetState == ChatInput.None) EnterTransition.None else enter) togetherWith (if (initialState == ChatInput.None) ExitTransition.None else exit)) using resize
                            },
                            contentAlignment = Alignment.BottomCenter,
                            label = "choice",
                        ) { input -> Choice(input, OnboardingChatSpec.optionGap) }
                        androidx.compose.animation.AnimatedVisibility(visible = state.textShown, enter = enter + androidx.compose.animation.expandVertically(), exit = exit + androidx.compose.animation.shrinkVertically()) {
                            Column_(Modifier.padding(bottom = 12.dp)) {
                                TextInput(
                                    draft = draft,
                                    placeholder = state.placeholder ?: stringResource(R.string.cloud_chat_placeholder),
                                    ink = ink,
                                    onDraft = { draft = it },
                                    onSend = send,
                                    // One answer at a time: what is typed waits in the field for the one on its way.
                                    canSend = state.pending == null,
                                )
                            }
                        }
                    }
                } else {
                    AnimatedContent(
                        targetState = state.shownInput.takeUnless { it is ChatInput.Step } ?: ChatInput.None,
                        transitionSpec = {
                            ((if (targetState == ChatInput.None) EnterTransition.None else enter) togetherWith (if (initialState == ChatInput.None) ExitTransition.None else exit)) using resize
                        },
                        contentAlignment = Alignment.BottomCenter,
                        label = "input",
                    ) { input ->
                        when (input) {
                            is ChatInput.Text -> Column_(Modifier.padding(bottom = 12.dp)) {
                                TextInput(
                                    draft = draft,
                                    placeholder = input.placeholder ?: stringResource(R.string.cloud_chat_placeholder),
                                    ink = ink,
                                    onDraft = { draft = it },
                                    onSend = send,
                                )
                            }
                            else -> Choice(input, 12.dp)
                        }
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
private fun Column_(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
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

    /** The agent's [text], or its dots while it works on it; [face]: the first of its turn, with the face beside it. */
    data class Agent(override val key: String, val text: String?, override val gap: Dp, val face: Boolean = false) : ChatRow

    /** A setup step's card, under the message that offers it. */
    data class Card(val card: SetupStepCard) : ChatRow {
        override val key = "card-${card.item}"
        override val gap = OnboardingChatSpec.gapRun
    }

    data class User(override val key: String, val text: String, val sending: Boolean, override val gap: Dp) : ChatRow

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
                rows += agent(item.text)
                cards[item.id]?.let { rows += ChatRow.Card(it) }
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
private fun AgentSide(face: ChatAvatar?, gutter: Dp, content: @Composable () -> Unit) {
    if (gutter == 0.dp) return content()
    Row(Modifier.fillMaxWidth()) {
        Box(Modifier.width(gutter).padding(top = SetupStepCardSpec.faceTop)) { if (face != null) ChatFace(face) }
        Box(Modifier.weight(1f)) { content() }
    }
}

/**
 * The agent's bubble: frosted, at the start. With no [text] yet it holds
 * three bouncing dots; when the text comes the bubble springs to its size
 * in place and the words fade in.
 */
@Composable
private fun AgentBubble(text: String?, max: Dp, ink: Color, onLink: ((String) -> Unit)? = null) {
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
                Box(Modifier.graphicsLayer { alpha = words.value }.padding(horizontal = OnboardingChatSpec.paddingHorizontal, vertical = OnboardingChatSpec.paddingVertical)) {
                    // The gradient's ink, as every Cloud step's words.
                    WithHappyColors(HappyTheme.colors.copy(text = ink)) { MarkdownView(chatMarkdown(text), onLink = onLink) }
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

/** The person's bubble, filled with the ink at the end; [entering], it springs up from the input. */
@Composable
private fun UserBubble(text: String, max: Dp, ink: Color, sending: Boolean, entering: Boolean) {
    val shape = RoundedCornerShape(OnboardingChatSpec.radius)
    val appear = remember { Animatable(if (entering) 0f else 1f) }
    LaunchedEffect(Unit) { appear.animateTo(1f, spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow)) }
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
    Row(Modifier.padding(horizontal = 18.dp, vertical = 18.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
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
private fun TextInput(draft: String, placeholder: String, ink: Color, onDraft: (String) -> Unit, onSend: () -> Unit, canSend: Boolean = true) {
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

/** One option: a Cloud step's glass row, its label and a chevron. */
@Composable
private fun OptionRow(label: String, ink: Color, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = OnboardingChatSpec.option)
            .glass(RoundedCornerShape(CloudSpec.rowRadius))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = OnboardingChatSpec.option_, color = ink, modifier = Modifier.weight(1f))
        Icon(Ionicon.ChevronForward, 18.dp, ink.copy(alpha = 0.45f))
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
