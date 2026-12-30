@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.keyframes
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.material3.CircularProgressIndicator
import com.slopus.happy.ui.chat.MarkdownProse
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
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
import androidx.compose.ui.graphics.graphicsLayer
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
import androidx.compose.ui.unit.Density
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.viewmodel.compose.viewModel
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.ChatStep
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.OnboardingChatMetrics
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.analytics.ProviderKind
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.MarkdownSpan
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.PortraitOnPhone
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.flow.first

/**
 * The onboarding chat's numbers, one for each thing, shared with iOS and Desktop. Every bubble, card, attachment,
 * option and the field reads them from here; the cards' own bands are [SetupStepCardSpec]'s, the motion
 * [OnboardingMotion]'s, the resting place [AnchorSpec]'s.
 */
internal object OnboardingChatSpec {
    /** The column, centred, and its inset at each side. */
    val columnMaxWidth = 640.dp
    val inset = 16.dp
    /** A bubble's corners, and those that join a neighbour of its own run on its sender's side ([chatShape]). */
    val radius = 20.dp
    val joined = 6.dp
    val paddingHorizontal = 16.dp
    val paddingVertical = 10.dp
    /** Inside a run: a message, its attachments, its card. */
    val gapRun = 4.dp
    /** Between turns. */
    val gapTurn = 16.dp
    /** From the agent's last row to what it offers: options, the looks, Complete; a problem too. */
    val gapOffer = 12.dp
    /** A bubble's share of the column at most. */
    const val WIDTH = 0.82f
    /** The widest a card gets on the agent's side ([cardWidth]). */
    val cardMaxWidth = 560.dp
    /** The agent at work: a bubble one line tall. */
    val dotsWidth = 64.dp
    val dot = 8.dp
    val dotGap = 6.dp
    val dotHop = 4.dp
    const val DOT_CYCLE = 1200
    const val DOT_STAGGER = 160
    /** The field at one line, across the column; [send] is [sendInset] inside its end, on a 48 target. */
    val field = 48.dp
    val fieldPadding = 18.dp
    val send = 36.dp
    val sendInset = 6.dp
    const val FIELD_LINES = 5
    /** An option's pill, and every filled action's ([ChatAction]). */
    val option = 44.dp
    val optionPadding = 18.dp
    val optionGap = 8.dp
    /** Under the field. */
    val floor = 12.dp
    val text = happyTextStyle(fontSize = 16, lineHeight = 22)
    /** The agent's Markdown in [text]: 8 between its blocks, 4 between a list's items. */
    val prose = MarkdownProse(text, listGap = 4.dp, gap = 8.dp)
    /** An option's label, a filled action's and a quiet word's beside it. */
    val action = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    /** Said beside the bubbles: a problem, Reconnecting. */
    val caption = happyTextStyle(fontSize = 13, lineHeight = 18)
    /** The agent bubble's surface: nearly opaque, so it stands out on the gradient's palest part. */
    const val BUBBLE_ALPHA = 0.96f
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
    /** A row's bubble, by its row's key: `agent-0`, `user-0`. */
    fun bubble(row: String) = "onboarding-chat-bubble-$row"
}

/**
 * The onboarding chat of [server] (`chatting`): its model ([OnboardingChatModel])
 * reads it while the page is resumed, keeps the answer on its way in prefs
 * ([PrefsPendingAnswers]), and Complete hands the server, under its real
 * name, to [onCompleted]. Back is [onBack], as system back. The same page
 * is there while the server is still made, with nothing to read yet.
 */
@Composable
internal fun OnboardingChatPage(
    api: OnboardingChatApi,
    /** Null while it is made: the same page, the agent about to speak, so nothing on it starts over as the chat begins. */
    server: CloudServer?,
    onCompleted: (CloudServer) -> Unit,
    onBack: () -> Unit,
    canGoBack: Boolean,
    /** Back comes and goes on this page (it has none while its server is made or opens), and its rows never move for it. */
    keepsBar: Boolean = false,
    /** Leaves the page with the account still signed in and the chat as it is: Back once Complete failed, where [canGoBack] has no servers to go to. */
    onLeave: () -> Unit = {},
    /** The setup steps' and the theme input's doing ([SetupStepHost]); null, the cards show with nothing to do them. */
    steps: SetupStepHost? = null,
    /** The chat's first read is on screen, with whose face it has: the page's arrival, told once. */
    onRead: @Composable (ChatAvatar?) -> Unit = {},
    /** Where the sign-in this chat is part of began, for analytics. */
    surface: OnboardingSurface = OnboardingSurface.FirstLaunch,
    membership: com.slopus.happy.connection.CloudMembership? = null,
) {
    val context = LocalContext.current.applicationContext
    val model = if (server == null) null else viewModel(key = "onboarding-chat-${server.id}") {
        OnboardingChatModel(api, server.id, PrefsPendingAnswers(context.getSharedPreferences(PrefsPendingAnswers.PREFS, android.content.Context.MODE_PRIVATE), membership), metrics = OnboardingChatMetrics())
    }
    model?.metrics?.surface = { surface }
    LifecycleResumeEffect(model) {
        model?.show()
        onPauseOrDispose { model?.hide() }
    }
    // Gone from a page still in front, the chat was left: opened again, it is told anew. Covered by another page,
    // recreated or in the background, it wasn't.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val activity = LocalActivity.current
    DisposableEffect(model) {
        onDispose { if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && activity?.isChangingConfigurations != true) model?.metrics?.left() }
    }
    if (steps != null && model != null) LaunchedEffect(model, steps) { steps.answeredHere.collect { model.metrics?.stepAnswered(it.item, it.done, it.at) } }
    // A step's gate turned, as the server said: the chat reads again at once, and its own item for the step comes.
    if (steps != null && model != null) LaunchedEffect(model, steps) { steps.eachGateChange(model::gateChanged) }
    val state = model?.state?.collectAsStateWithLifecycle()?.value ?: remember { OnboardingChatState() }
    // Another device may finish from any turn, including while Complete is on screen.
    state.completedServer?.let { named -> LaunchedEffect(model, named) { onCompleted(named) } }
    if (state.continueOnDesktop && state.problem == null) {
        CompanionWait(onBack.takeIf { canGoBack })
        return
    }
    if (state.items.isNotEmpty()) onRead(state.avatar)
    // Complete failed: never a page with no way out.
    val stopped = state.status == ChatStatus.Completable && state.problem != null
    // The chat's own media is read as the chat is, at its own route.
    val media = remember(api, server?.id) { ChatMedia(load = { image -> image.media?.let { id -> server?.let { api.media(it.id, id) } } }) }
    OnboardingChatScreen(
        state = state,
        onSend = { model?.send(it) },
        onInstalled = { model?.installed(it) },
        onSkip = { model?.skip(it) },
        onPick = { model?.pick(it.id, it.label) },
        onPickAll = { model?.pickAll(it) },
        media = media,
        onComplete = { model?.complete(onCompleted) },
        onRetry = {
            // Before the first read the chat hasn't arrived: no place to tell it on.
            if (state.items.isNotEmpty()) Analytics.control(Control.Retry, step = state.awaitedStep?.let { ChatStep.of(it.step) })
            model?.retry(onCompleted)
        },
        onBack = {
            if ((canGoBack || stopped) && state.items.isNotEmpty()) Analytics.control(Control.Back)
            if (canGoBack) onBack() else onLeave()
        },
        canGoBack = canGoBack || stopped,
        keepsBar = keepsBar || canGoBack || stopped,
        steps = steps,
        metrics = model?.metrics,
    )
}

/**
 * The onboarding chat, full screen, as the next step of Happy Cloud's
 * sign-up: the first screen's Grain Gradient behind everything and one
 * column (at most 640, 16 in), laid out from the top ([SteadyChatPage]):
 * its first row, the agent's dots before the first read included, reads
 * from 30% down, and every batch after it does too.
 * No title and no ⋮ (Steve); back, the Cloud steps' round glass control,
 * only where the account has other servers or Complete failed ([canGoBack]),
 * and otherwise system back stays on the chat.
 *
 * Spec ([OnboardingChatSpec]): the agent's messages are bubbles at the
 * start, the surface at 96% with a soft shadow and a light hairline
 * ([agentBubble]), its Markdown in 16/22; the person's at the end, filled
 * with the gradient's ink (#14112E, white in the dark) and its words in the
 * other colour. Bubbles are radius 20, 6 where they join a neighbour of the
 * same run, padded 16 by 10, at most 82% of the column; 4 apart in a run,
 * 16 between turns, 12 to what the agent offers.
 *
 * What the chat's input says: none, nothing; text, a 48 capsule on the
 * floor with its placeholder and a 36 ink circle with ↑ 6 inside its end;
 * options, 44 pills as wide as their labels, 8 apart, wrapping, from the
 * agent's leading edge. The field, the options, the dots and the cards are
 * all the agent bubble's surface; the person's bubble, Send once ready and
 * every filled action ([ChatAction]) are all the ink.
 * Completable has no input: Complete, a filled action where the options go.
 * A problem that needs the person is a bubble-like row there too. The
 * answer on its way shows at 70% with the input hidden, and "Reconnecting…"
 * under it after a few failed tries; it goes on by itself.
 *
 * Motion ([OnboardingMotion]), all on the system's animator duration scale:
 * - While the agent works its next bubble is there already, three dots
 *   hopping in turn; its message grows out of that bubble in place, the
 *   words fading in, as the transcript sets out for where it will rest.
 * - Any other bubble, card or attachment arrives from its sender's bottom
 *   corner; what is offered fades in once the words have settled, and out
 *   where it stands.
 * - The column is laid out from the top, so what comes in under a row never
 *   moves it; the scroll only glides down to the next batch.
 * - Everything sits over the keyboard's inset frame by frame
 *   ([WindowInsets.ime]).
 * - A downward drag on the transcript puts the keyboard away as it starts,
 *   and a tap on it does too; no drag brings the keyboard up.
 *
 * What a server with setup steps adds (docs/onboarding-chat.md):
 * - A face ([ChatAvatar]): a 28 disc beside the first bubble of each of the
 *   agent's turns, centred on its first line and 8 from it, every agent row
 *   starting 36 in so they line up. It fades in where it stays.
 * - A setup step's card ([SetupStepCardView]) under the message that offers
 *   it, a run's gap under, for good: it turns into what the step came to in
 *   place, the same size in every state. The server's own item for the step
 *   is never a bubble; what the agent says after it starts a new turn.
 * - Words beside options or a card (`text_open`), and the field offered on a wait that stalled ([SteadyChatPage]).
 * - A card first shown for a step already over is one line, what it came to ([SetupStepResultLine]).
 * - The theme input ([ChatThemePicker]) inline where options go: a tap tries a
 *   look, the whole page cross-fading to it; its pill keeps it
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
    /** The account has other servers to go back to, or Complete failed: a round glass back at the top. Without, there is no way back (Steve). */
    canGoBack: Boolean = false,
    /** Back's bar has its room, with Back in it or not yet. */
    keepsBar: Boolean = canGoBack,
    steps: SetupStepHost? = null,
    /** Several options ticked together, by id in the options' order: a `multiple` input's Continue. */
    onPickAll: (List<String>) -> Unit = {},
    /** Where the chat's pictures, recordings and documents are read; null: public addresses only. */
    media: ChatMedia? = null,
    onInstalled: (SetupStepCard) -> Unit = {},
    onSkip: (SetupStepCard) -> Unit = {},
    metrics: OnboardingChatMetrics? = null,
) {
    // Every Happy Cloud step holds a phone upright.
    PortraitOnPhone()
    // Steve, 2026-12-17: back only where other servers exist (or Complete failed); otherwise system back stays on the chat.
    BackHandler { if (canGoBack) onBack() }
    val draft = rememberSaveable { mutableStateOf("") }
    // Rows there when the transcript first had any don't enter: only what comes while it is watched does.
    val seen = remember { HashSet<String>() }
    val live by (steps?.live ?: NoSteps.live).collectAsStateWithLifecycle()
    val acts by (steps?.acts ?: NoSteps.acts).collectAsStateWithLifecycle()
    val trouble by (steps?.trouble ?: NoSteps.acts).collectAsStateWithLifecycle()
    val look by (steps?.look ?: NoSteps.look).collectAsStateWithLifecycle()
    val cards = remember(state.items, live, acts, trouble, state.awaiting) { setupCards(state.items, live, acts, trouble, state.awaiting) }
    val steadyRoom = remember { SteadyRoom() }
    if (steps != null && (cards.isNotEmpty() || state.input is ChatInput.Theme)) LaunchedEffect(steps) { steps.wake() }
    // The card the agent waits on, its step done here: answered with it (`installed`), as the server never answers a
    // card from its gates. Not the computer's or the app's, which the device's presence answers, nor notifications,
    // which Android's decision answers ([com.slopus.happy.push.NotificationConsentPromptEffect]).
    val awaitedCard = state.awaiting?.let(cards::get)?.takeIf { it.step == state.awaitedStep?.step }
    // After [OnboardingChatPage]'s arrival, in the order they are told; only what is on screen in front.
    if (metrics != null) {
        val front = LocalLifecycleOwner.current.lifecycle.currentStateAsState().value.isAtLeast(Lifecycle.State.RESUMED)
        LaunchedEffect(metrics, state, awaitedCard, front) { if (front) metrics.showing(state, awaitedCard, steps?.troubleCause) }
    }
    if (steps != null && awaitedCard != null && awaitedCard.phase is SetupStepCard.Phase.Done &&
        state.pending == null && state.problem == null &&
        awaitedCard.kind !in setOf(SetupStepCard.Kind.Computer, SetupStepCard.Kind.MobileApp, SetupStepCard.Kind.Notifications, SetupStepCard.Kind.Other)
    ) LaunchedEffect(steps, awaitedCard.item) { onInstalled(awaitedCard) }
    if (steps != null && acts && awaitedCard?.kind == SetupStepCard.Kind.Notifications) {
        LaunchedEffect(steps, awaitedCard.item) { steps.notificationCard(awaitedCard.item) }
    }
    // Only the active AI card follows the person's computers. Imports require a separate tap.
    if (steps != null && awaitedCard?.kind == SetupStepCard.Kind.Inference && awaitedCard.open) {
        DisposableEffect(steps, awaitedCard.item) {
            steps.lookForSignIns()
            onDispose { steps.stopLookingForSignIns() }
        }
    }
    val chatMedia = media ?: remember { ChatMedia(load = { null }) }
    val pictureLabel = stringResource(R.string.conversation_picture)
    val videoLabel = stringResource(R.string.artifact_video)
    chatMedia.entries = remember(state.items) { chatViewerEntries(state.items, pictureLabel, videoLabel) }
    androidx.compose.runtime.CompositionLocalProvider(LocalChatMedia provides chatMedia) {
        // A look tried or picked: the whole page, as it was, fades to the page in the new look.
        ThemeFade {
            // One page for every chat, as iOS has: laid out from the top, its first row reading from a third down, so the
            // dots before the first read and the words after it stand in one place (Kirill, 2026-12-21).
            SteadyChatPage(state, cards, look, draft, seen, steadyRoom, onSend, onPick, onPickAll, onSkip, onComplete, onRetry, onBack, canGoBack, keepsBar, steps)
        }
        // The chat's pictures and recordings whole, and a document in the app's preview, over the page.
        ChatViewerHost(chatMedia)
        ChatDocumentHost(chatMedia)
    }
}

/** A button of the chat, on [card]'s setup step where it is on one: `control_used` with its `step`. */
internal fun chatControl(control: Control, card: SetupStepCard? = null, providerKind: ProviderKind? = null) =
    Analytics.control(control, providerKind = providerKind, step = card?.let { ChatStep.of(it.step) }, leaves = false)

/** [action] on [card] as its `control_used`; Skip is an answer ([OnboardingChatMetrics]). */
private fun cardControl(action: SetupStepAction, card: SetupStepCard) = when (action) {
    SetupStepAction.Primary -> if (!card.acts && card.trouble) chatControl(Control.Retry, card)
    else chatControl(Control.ChatStepStart, card, card.focusedFound?.let { com.slopus.happy.analytics.providerKind(it.provider) })
    SetupStepAction.More -> chatControl(Control.More, card)
    SetupStepAction.Cancel -> chatControl(Control.ChatStepCancel, card)
    SetupStepAction.Skip -> Unit
}

/** No host: no step is known, nothing acts, and the look is the system's. */
private object NoSteps {
    val live = kotlinx.coroutines.flow.MutableStateFlow(emptyMap<String, SetupStepLive>())
    val acts = kotlinx.coroutines.flow.MutableStateFlow(false)
    val look = kotlinx.coroutines.flow.MutableStateFlow("system")
}

/**
 * [content] in the theme's colours, cross-fading ([OnboardingMotion.SWAP]) from what it was in the other
 * base when the theme turns light or dark: the old page keeps its own colours while it goes.
 */
@Composable
private fun ThemeFade(content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val kept = remember { HashMap<Boolean, com.slopus.happy.ui.theme.HappyColors>() }
    kept[colors.dark] = colors
    Crossfade(colors.dark, animationSpec = OnboardingMotion.swapping(), label = "theme") { dark ->
        WithHappyColors(kept[dark] ?: colors, content)
    }
}

/**
 * One row's content: the agent's bubble (its face beside the first of a turn), a step's card, the person's bubble
 * ([after]: how long it waits, unseen, for what was offered to fade), Complete, a problem or Reconnecting. [join]:
 * the corners it joins its run at. [onRest]: how much taller the row will be once it has grown ([growing]). A card first shown for a step already over is one line, what it came to:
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
    join: ChatJoin,
    onRest: (Int) -> Unit,
    steps: SetupStepHost?,
    onComplete: () -> Unit,
    onRetry: () -> Unit,
    after: Int = 0,
    onSkip: (SetupStepCard) -> Unit = {},
) {
    val context = LocalContext.current
    when (row) {
        is ChatRow.Agent -> ChatAgentSide(gutter, state.avatar.takeIf { row.face }, comes = entering) {
            AgentBubble(
                row.key, row.text, agentMax, ink, join, entering, onRest,
                onLink = { chatControl(Control.ChatOpenLink); com.slopus.happy.ui.gates.openUrl(context, it) }, fromDots = remember { row.key in dotted },
            )
        }
        is ChatRow.Attachments -> ChatAgentSide(gutter) { Box(Modifier.arriving(entering)) { ChatAttachments(row.item, row.attachments, agentMax, ink, join) } }
        is ChatRow.Card -> ChatAgentSide(gutter) {
            // Over already when it first showed: one line, what it came to. One seen open stays a card, on either look's page.
            if (row.card.open) opened += row.key
            val compact = row.key !in opened
            val active = row.card.item == state.awaiting && row.card.step == state.awaitedStep?.step && state.pending == null
            when {
                compact -> SetupStepResultLine(row.card, ink, join, Modifier.arriving(entering))
                else -> SetupStepCardView(
                    row.card, ink,
                    modifier = Modifier.arriving(entering),
                    join = join,
                    onRest = onRest,
                    onAction = {
                        if (active) when {
                            row.card.kind == SetupStepCard.Kind.Computer -> onSkip(row.card)
                            it == SetupStepAction.Skip -> onSkip(row.card)
                            else -> {
                                cardControl(it, row.card)
                                steps?.perform(it, row.card)
                            }
                        }
                    },
                    onImport = { found ->
                        if (active) {
                            val again = found.state is FoundSignIn.State.Failed
                            chatControl(if (again) Control.Retry else Control.ChatImportFound, row.card, com.slopus.happy.analytics.providerKind(found.provider))
                            steps?.import(found)
                        }
                    },
                )
            }
        }
        // Where something was offered it waits for that to fade: never drawn over the options.
        is ChatRow.User -> UserBubble(row.key, row.text, bubbleMax, ink, join, sending = row.sending, entering = entering, after = after)
        ChatRow.Complete -> ChatAgentSide(gutter) {
            ChatAction(
                title = stringResource(R.string.cloud_chat_complete),
                ink = ink,
                onClick = {
                    chatControl(Control.ChatComplete)
                    onComplete()
                },
                modifier = Modifier.appearing(entering).testTag(OnboardingChatTags.COMPLETE),
                loading = state.completing,
            )
        }
        is ChatRow.Problem -> ChatAgentSide(gutter) { ProblemRow(row.problem, ink, onRetry, Modifier.appearing(entering)) }
        is ChatRow.Reconnecting -> Box(Modifier.appearing(entering)) {
            val words = @Composable { align: TextAlign ->
                Text(stringResource(R.string.cloud_chat_reconnecting), style = OnboardingChatSpec.caption, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), textAlign = align, modifier = Modifier.fillMaxWidth())
            }
            // On the side of what it is about: the person's answer, or Complete.
            if (row.side == ChatSide.Person) words(TextAlign.End) else ChatAgentSide(gutter) { words(TextAlign.Start) }
        }
        // Drawn by the page ([SteadyChatPage]).
        is ChatRow.Choice -> Unit
    }
}

/** One centred stretch of the chat's column. */
@Composable
internal fun Column_(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().then(modifier), contentAlignment = Alignment.TopCenter) {
        Box(Modifier.padding(horizontal = OnboardingChatSpec.inset).widthIn(max = OnboardingChatSpec.columnMaxWidth).fillMaxWidth()) { content() }
    }
}

/**
 * One row of the transcript, with the room over it (the page's to lay out). The agent's rows are
 * keyed by their turn ("agent-n"), so the bubble that types is the one its
 * message grows in; the person's too ("user-n"), so the answer on its way
 * and the item the server makes of it are one bubble.
 */
internal sealed interface ChatRow {
    val key: String
    val gap: Dp

    /**
     * The agent's [text], or its dots while it works on it; [face]: the first of its turn, with the face beside it.
     */
    data class Agent(override val key: String, val text: String?, override val gap: Dp, val face: Boolean = false) : ChatRow

    /** A setup step's card, under the message that offers it. */
    data class Card(val card: SetupStepCard) : ChatRow {
        override val key = "card-${card.item}"
        override val gap = OnboardingChatSpec.gapRun
    }

    data class User(override val key: String, val text: String, val sending: Boolean, override val gap: Dp) : ChatRow

    /** An agent item's pictures, recordings, links and files, under its words on its side ([ChatAttachments]). */
    data class Attachments(val item: String, val attachments: List<com.slopus.happy.connection.ChatAttachment>) : ChatRow {
        override val key = "attachments-$item"
        override val gap = OnboardingChatSpec.gapRun
    }

    /** What the agent offers to pick (options, the looks), inline under its words on its side. */
    data class Choice(val input: ChatInput, val replyTo: String?) : ChatRow {
        override val key = "choice-$replyTo"
        override val gap = OnboardingChatSpec.gapOffer
    }

    data object Complete : ChatRow {
        override val key = "complete"
        override val gap = OnboardingChatSpec.gapOffer
    }

    /** Under what is still on its way, on its [side]. */
    data class Reconnecting(val side: ChatSide) : ChatRow {
        override val key = "reconnecting"
        override val gap = OnboardingChatSpec.gapRun
    }

    data class Problem(val problem: ChatProblem, override val gap: Dp = OnboardingChatSpec.gapOffer) : ChatRow {
        override val key = "problem"
    }
}

/** The side whose run a row is part of; null for what stands outside one. */
private val ChatRow.run: ChatSide?
    get() = when (this) {
        is ChatRow.Agent, is ChatRow.Attachments, is ChatRow.Card -> ChatSide.Agent
        is ChatRow.User -> ChatSide.Person
        else -> null
    }

/** The corners [index]'s row joins its neighbours at: those a run's gap from it, on its own side. */
internal fun List<ChatRow>.join(index: Int): ChatJoin {
    val side = this[index].run ?: return ChatJoin()
    fun joins(over: ChatRow?, under: ChatRow?) = over?.run == side && under?.run == side && under.gap == OnboardingChatSpec.gapRun
    return ChatJoin(above = joins(getOrNull(index - 1), this[index]), below = joins(this[index], getOrNull(index + 1)))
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
        if (item.role == ChatRole.User && (item.step != null || item.hidden)) {
            turn = false
            continue
        }
        when (item.role) {
            ChatRole.Agent -> {
                val card = cards[item.id]
                rows += agent(item.text)
                if (item.attachments.isNotEmpty()) rows += ChatRow.Attachments(item.id, item.attachments)
                card?.let { rows += ChatRow.Card(it) }
            }
            ChatRole.User -> {
                turn = false
                rows += ChatRow.User("user-${users++}", item.text, sending = false, gap = gap(ChatRole.User))
            }
        }
    }
    // A card's Skip is said by its card, never a bubble.
    state.pending?.let { pending ->
        if (pending.message !is ChatMessage.Step && (pending.message as? ChatMessage.Option)?.id != SKIP_STEP) {
            rows += ChatRow.User("user-$users", pending.label, sending = true, gap = gap(ChatRole.User))
        }
        if (state.reconnecting) rows += ChatRow.Reconnecting(ChatSide.Person)
    }
    if (state.pending != null) turn = false
    // The options and looks are offered inline, under the agent's words.
    state.shownChoice.takeIf { it != ChatInput.None }?.let { rows += ChatRow.Choice(it, state.awaiting) }
    if (state.typing && state.problem != ChatProblem.Read) rows += agent(null)
    if (state.status == ChatStatus.Completable && state.pending == null) {
        rows += ChatRow.Complete
        if (state.completing && state.reconnecting) rows += ChatRow.Reconnecting(ChatSide.Agent)
    }
    state.problem?.let { rows += ChatRow.Problem(it, if (rows.lastOrNull()?.run == ChatSide.Person) OnboardingChatSpec.gapTurn else OnboardingChatSpec.gapOffer) }
    return rows
}

/**
 * The agent's side of a row: [gutter] kept at the start for the face, then the rest of the column. [face] stands there
 * centred on the row's first line, and never moves; one that [comes] with its row fades in once the words have settled.
 */
@Composable
internal fun ChatAgentSide(gutter: Dp, face: ChatAvatar? = null, comes: Boolean = false, content: @Composable () -> Unit) {
    if (gutter == 0.dp) return content()
    Row(Modifier.fillMaxWidth()) {
        Box(Modifier.width(gutter).padding(top = (oneLine() - SetupStepCardSpec.face) / 2)) {
            if (face != null) ChatFace(face, Modifier.appearing(comes))
        }
        Box(Modifier.weight(1f)) { content() }
    }
}

/** A bubble with one line in it, 42 at the usual text size: the dots' height, and what the face is centred on. */
@Composable
internal fun oneLine(): Dp = with(LocalDensity.current) { oneLine(OnboardingChatSpec.text) } + OnboardingChatSpec.paddingVertical * 2

/** A line of [style] as text is laid out: Android scales large text less the larger it is, and a line keeps its share of the letters, not its own scale. */
internal fun Density.oneLine(style: TextStyle): Dp = style.fontSize.toDp() * (style.lineHeight.value / style.fontSize.value)

/** A card's width: the whole agent side, at most 560, the same for every card. */
internal fun Modifier.cardWidth(): Modifier = widthIn(max = OnboardingChatSpec.cardMaxWidth).fillMaxWidth()

/**
 * The agent's bubble, at the start. With no [said] yet it holds three
 * hopping dots; when the words come the bubble grows to their size in place
 * and they fade in.
 */
@Composable
private fun AgentBubble(row: String, said: String?, max: Dp, ink: Color, join: ChatJoin, entering: Boolean, onRest: (Int) -> Unit, onLink: ((String) -> Unit)? = null, fromDots: Boolean = false) {
    // [fromDots]: it takes the place of the dots another list showed, so it is those dots first and grows from them.
    var dots by remember { mutableStateOf(fromDots) }
    LaunchedEffect(Unit) { dots = false }
    val text = said.takeUnless { dots }
    val typing = stringResource(R.string.cloud_chat_typing)
    // The words fade in as the bubble grows; a message there from the start shows at once.
    val words = remember { Animatable(if (text == null) 0f else 1f) }
    LaunchedEffect(text != null) { if (text != null) words.animateTo(1f, OnboardingMotion.moving()) }
    // With animations off the words are there as the dots go, never an empty bubble between them.
    val still = rememberReduceMotion()
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Box(
            Modifier
                .arriving(entering && !fromDots)
                .widthIn(max = max)
                .agentBubble(chatShape(join), ink)
                .growing(onRest)
                .then(if (text == null) Modifier.testTag(OnboardingChatTags.TYPING).semantics { contentDescription = typing } else Modifier.testTag(OnboardingChatTags.bubble(row))),
        ) {
            if (text == null) {
                Dots(ink)
            } else {
                Box(Modifier.graphicsLayer { alpha = if (still) 1f else words.value }.padding(horizontal = OnboardingChatSpec.paddingHorizontal, vertical = OnboardingChatSpec.paddingVertical)) {
                    // The gradient's ink, as every Cloud step's words.
                    WithHappyColors(HappyTheme.colors.copy(text = ink)) { MarkdownView(chatMarkdown(text), onLink = onLink, prose = OnboardingChatSpec.prose) }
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

/** The person's bubble, filled with the ink at the end; [entering], it arrives [after] ms on (unseen until then). */
@Composable
private fun UserBubble(row: String, text: String, max: Dp, ink: Color, join: ChatJoin, sending: Boolean, entering: Boolean, after: Int = 0) {
    val sent by animateFloatAsState(if (sending) 0.7f else 1f, OnboardingMotion.swapping(), label = "sent")
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
        Box(
            Modifier
                .widthIn(max = max)
                .testTag(OnboardingChatTags.bubble(row))
                .arriving(entering, ChatSide.Person, after)
                .graphicsLayer { alpha = sent }
                .clip(chatShape(join, ChatSide.Person))
                .background(ink)
                .padding(horizontal = OnboardingChatSpec.paddingHorizontal, vertical = OnboardingChatSpec.paddingVertical),
        ) {
            Text(text, style = OnboardingChatSpec.text, color = inverseInk(ink))
        }
    }
}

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

/** The agent at work: three dots in the secondary text's colour, hopping in turn (still with reduced motion), in a bubble one line tall. */
@Composable
private fun Dots(ink: Color) {
    val spec = OnboardingChatSpec
    val still = rememberReduceMotion()
    val transition = rememberInfiniteTransition(label = "typing")
    Row(
        Modifier.width(spec.dotsWidth).height(oneLine()),
        horizontalArrangement = Arrangement.spacedBy(spec.dotGap, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        repeat(3) { index ->
            val hop by transition.animateFloat(
                initialValue = 0f,
                targetValue = 0f,
                animationSpec = infiniteRepeatable(
                    keyframes {
                        durationMillis = spec.DOT_CYCLE
                        0f at 0
                        1f at 200 using FastOutSlowInEasing
                        0f at 420 using FastOutSlowInEasing
                        0f at spec.DOT_CYCLE
                    },
                    initialStartOffset = StartOffset(index * spec.DOT_STAGGER),
                ),
                label = "dot$index",
            )
            Box(
                Modifier
                    .size(spec.dot)
                    .graphicsLayer { translationY = if (still) 0f else -hop * spec.dotHop.toPx() }
                    .clip(CircleShape)
                    .background(ink.copy(alpha = StartSpec.SECONDARY_ALPHA)),
            )
        }
    }
}

/**
 * The text input: a capsule of the agent bubble's surface holding the field and, inside its end, the send circle in
 * the ink. One line is 48 tall; it grows to five, then scrolls, Send staying at its foot.
 */
@Composable
internal fun TextInput(draft: String, placeholder: String, ink: Color, onDraft: (String) -> Unit, onSend: () -> Unit, canSend: Boolean = true) {
    val spec = OnboardingChatSpec
    val ready = draft.isNotBlank() && canSend
    val label = stringResource(R.string.cloud_chat_send)
    val fill by animateColorAsState(if (ready) ink else ink.copy(alpha = ChatActionSpec.OFF_FILL), OnboardingMotion.swapping(), label = "send")
    Row(
        Modifier.fillMaxWidth().heightIn(min = spec.field).agentBubble(RoundedCornerShape(spec.field / 2), ink),
        verticalAlignment = Alignment.Bottom,
    ) {
        BasicTextField(
            value = draft,
            onValueChange = onDraft,
            textStyle = spec.text.copy(color = ink),
            cursorBrush = SolidColor(ink),
            maxLines = spec.FIELD_LINES,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.weight(1f).padding(start = spec.fieldPadding).padding(vertical = 13.dp).testTag(OnboardingChatTags.FIELD),
            decorationBox = { field ->
                Box {
                    if (draft.isEmpty()) Text(placeholder, style = spec.text, color = ink.copy(alpha = 0.5f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    field()
                }
            },
        )
        // The whole end of the field is the target; the circle is [OnboardingChatSpec.sendInset] in from its edges.
        Box(
            Modifier
                .size(spec.field)
                .clip(CircleShape)
                .clickable(enabled = ready, role = Role.Button, onClick = onSend)
                .semantics { contentDescription = label }
                .testTag(OnboardingChatTags.SEND)
                .padding(spec.sendInset)
                .clip(CircleShape)
                .background(fill),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Ionicon.ArrowUp, 20.dp, if (ready) inverseInk(ink) else ink.copy(alpha = ChatActionSpec.OFF_INK))
        }
    }
}

/** How a filled action reads while it can't be pressed. */
internal object ChatActionSpec {
    const val OFF_FILL = 0.12f
    const val OFF_INK = 0.4f
    /** Over the ink while pressed. */
    const val PRESSED = 0.8f
    /** A row's own action, small in its row; its target is still 48. */
    val small = 32.dp
    val smallPadding = 14.dp
    val smallLabel = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    val spinner = 18.dp
}

/**
 * Every filled action in the chat (a card's primary, Continue, the look kept, Complete): the option's pill in the ink
 * of the person's bubbles, as wide as its words unless [modifier] says. A label too long for a line takes two, never an
 * ellipsis. While [loading] it spins, saying [loadingTitle] or nothing, its label's room kept.
 */
@Composable
internal fun ChatAction(
    title: String,
    ink: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    loadingTitle: String? = null,
    small: Boolean = false,
) {
    val spec = OnboardingChatSpec
    val presses = remember { MutableInteractionSource() }
    val pressed by presses.collectIsPressedAsState()
    val on = enabled || loading
    val fill by animateColorAsState(
        ink.copy(alpha = if (!on) ChatActionSpec.OFF_FILL else if (pressed) ChatActionSpec.PRESSED else 1f), OnboardingMotion.swapping(), label = "action",
    )
    val color = if (on) inverseInk(ink) else ink.copy(alpha = ChatActionSpec.OFF_INK)
    val height = if (small) ChatActionSpec.small else spec.option
    val style = if (small) ChatActionSpec.smallLabel else spec.action
    Box(
        modifier
            .heightIn(min = height)
            .clip(RoundedCornerShape(height / 2))
            .drawBehind { drawRect(fill) }
            .clickable(presses, indication = null, enabled = enabled && !loading, role = Role.Button, onClick = onClick)
            .padding(horizontal = if (small) ChatActionSpec.smallPadding else spec.optionPadding, vertical = 2.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (loading && loadingTitle != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CircularProgressIndicator(Modifier.size(ChatActionSpec.spinner), color = color, strokeWidth = 2.dp)
                Text(loadingTitle, style = style, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        } else {
            Text(title, style = style, color = color, textAlign = TextAlign.Center, modifier = Modifier.alpha(if (loading) 0f else 1f))
            if (loading) CircularProgressIndicator(Modifier.size(ChatActionSpec.spinner), color = color, strokeWidth = 2.dp)
        }
    }
}

/**
 * One option: a pill of the agent bubble's surface, 44 tall and as wide as its label up to the agent's side; a longer
 * label wraps in it and the pill grows. With several to pick ([ticked] not null) a circle before the label, filled in
 * the ink with a check while ticked, and a tap ticks or unticks it: the pill is one size either way.
 */
@Composable
internal fun OptionPill(label: String, ink: Color, enabled: Boolean = true, ticked: Boolean? = null, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val spec = OnboardingChatSpec
    Row(
        modifier
            .heightIn(min = spec.option)
            .agentBubble(RoundedCornerShape(spec.option / 2), ink)
            .then(
                if (ticked == null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                else Modifier.toggleable(value = ticked, enabled = enabled, role = Role.Checkbox) { onClick() },
            )
            .padding(horizontal = spec.optionPadding, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (ticked != null) ChatTick(ticked, ink)
        Text(label, style = spec.action, color = ink, modifier = Modifier.weight(1f, fill = false))
    }
}

/** Whether it is picked, where several can be: a circle, filled in the ink with a check once it is. */
@Composable
internal fun ChatTick(on: Boolean, ink: Color, modifier: Modifier = Modifier) {
    Crossfade(on, modifier.size(ChatMediaSpec.tick), OnboardingMotion.swapping(), label = "tick") { ticked ->
        if (ticked) Box(Modifier.fillMaxSize().clip(CircleShape).background(ink), contentAlignment = Alignment.Center) { Icon(Ionicon.Checkmark, 14.dp, inverseInk(ink)) }
        else Box(Modifier.fillMaxSize().border(1.5.dp, ink.copy(alpha = 0.35f), CircleShape))
    }
}

/** What went wrong for good, where the agent's offers go and on its bubble's surface; where trying again can help, all of it tries again. */
@Composable
private fun ProblemRow(problem: ChatProblem, ink: Color, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    val words = stringResource(
        when (problem) {
            ChatProblem.Step -> R.string.forms_send_failed
            ChatProblem.Read -> R.string.cloud_chat_read_failed
            ChatProblem.Complete -> R.string.cloud_chat_complete_failed
            ChatProblem.Limited -> R.string.cloud_chat_limited
            ChatProblem.Invalid -> R.string.cloud_chat_invalid
            ChatProblem.Gone -> R.string.cloud_chat_gone
            ChatProblem.TooLong -> R.string.cloud_chat_too_long
        },
    )
    val retries = problem == ChatProblem.Step || problem == ChatProblem.Read || problem == ChatProblem.Complete
    Row(
        modifier
            .testTag(OnboardingChatTags.PROBLEM)
            .heightIn(min = OnboardingChatSpec.option)
            .agentBubble(chatShape(), ink)
            .then(if (retries) Modifier.clickable(role = Role.Button, onClick = onRetry) else Modifier)
            .padding(horizontal = OnboardingChatSpec.paddingHorizontal, vertical = OnboardingChatSpec.paddingVertical),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Ionicon.AlertCircleOutline, 18.dp, HappyTheme.colors.textDestructive)
        Text(words, style = OnboardingChatSpec.caption, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), modifier = Modifier.weight(1f, fill = false))
        if (retries) {
            Text(stringResource(R.string.team_server_try_again), style = OnboardingChatSpec.caption.copy(fontWeight = FontWeight.SemiBold), color = ink, maxLines = 1, softWrap = false)
        }
    }
}
