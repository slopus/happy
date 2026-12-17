package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.RepeatMode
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
 * reads it while the page is resumed, and Complete hands the server, under
 * its real name, to [onCompleted]. Back is [onBack], as system back.
 */
@Composable
internal fun OnboardingChatPage(api: OnboardingChatApi, server: CloudServer, onCompleted: (CloudServer) -> Unit, onBack: () -> Unit, canGoBack: Boolean) {
    val model = viewModel(key = "onboarding-chat-${server.id}") { OnboardingChatModel(api, server.id) }
    LifecycleResumeEffect(model) {
        model.show()
        onPauseOrDispose { model.hide() }
    }
    val state by model.state.collectAsStateWithLifecycle()
    OnboardingChatScreen(
        state = state,
        onSend = model::send,
        onPick = { model.pick(it.id, it.label) },
        onComplete = { model.complete(onCompleted) },
        onRetry = { model.retry(onCompleted) },
        onReturnedTaken = model::returnedTaken,
        onBack = onBack,
        canGoBack = canGoBack,
    )
}

/**
 * The onboarding chat, full screen, as the next step of Happy Cloud's
 * sign-up: the first screen's Grain Gradient behind everything and one
 * column, Happy Cloud's (at most 440, 20 in), growing from the bottom over
 * the input (a short transcript sits on its foot) and fading 24 at its top. No title and no ⋮ (Steve); back, the Cloud steps'
 * round glass control, only where the account has other servers
 * ([canGoBack]), and otherwise system back stays on the chat.
 *
 * Spec: the agent's messages are
 * frosted glass (the bar's: the surface at 72% with a light hairline) at
 * the start, its Markdown (paragraphs, bold, italic, links, lists) in
 * 16/23; the person's at the end, filled with the gradient's ink (#14112E,
 * white in the dark) and its words in the other colour. Bubbles are radius
 * 22, padded 16 by 11, at most 86% of the column; 4 apart in a run, 14
 * between turns. While the agent works, a glass bubble of three 7 dots
 * pulses where its next message will be. A message being sent is at 60%.
 *
 * Under the transcript is exactly what the chat's input says: none,
 * nothing; text, a 52 glass capsule with its placeholder and a 40 ink
 * circle with ↑ inside its end; options, stacked 56 glass rows (radius 20,
 * the Cloud steps' rows) 10 apart, each its label in 17 semibold with a
 * chevron, sending its id. Completable has no input: the steps' primary
 * pill, Complete, at least 280 wide and centred, under the last agent
 * message. A problem is a glass capsule under it: what didn't go through,
 * then Try again, the whole capsule one target.
 */
@Composable
internal fun OnboardingChatScreen(
    state: OnboardingChatState,
    onSend: (String) -> Unit,
    onPick: (ChatOption) -> Unit,
    onComplete: () -> Unit,
    onRetry: () -> Unit,
    onReturnedTaken: () -> Unit,
    onBack: () -> Unit,
    /** The account has other servers to go back to: a round glass back at the top. Without, there is no way back (Steve). */
    canGoBack: Boolean = false,
) {
    // Every Happy Cloud step holds a phone upright.
    PortraitOnPhone()
    // Steve, 2026-12-17: back only where other servers exist; otherwise system back stays on the chat.
    BackHandler { if (canGoBack) onBack() }
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val list = rememberLazyListState()
    var draft by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(state.returned) {
        val returned = state.returned ?: return@LaunchedEffect
        if (draft.isBlank()) draft = returned
        onReturnedTaken()
    }
    val rows = chatRows(state)
    // The newest at the foot, kept in view as the chat grows.
    LaunchedEffect(rows.size, rows.lastOrNull()) { if (rows.isNotEmpty()) list.animateScrollToItem(rows.lastIndex) }
    Box(Modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
            modifier = Modifier.fillMaxSize(),
            maxRate = OnboardingChatSpec.SKY_RATE,
            held = { list.isScrollInProgress },
        )
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).union(WindowInsets.ime))) {
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                val bubbleMax = (minOf(maxWidth, OnboardingChatSpec.columnMaxWidth) - OnboardingChatSpec.inset * 2) * OnboardingChatSpec.WIDTH
                LazyColumn(
                    state = list,
                    // Under the bar, never behind it: the transcript fades out at its top edge, as a Cloud step's words do.
                    modifier = Modifier.fillMaxSize().padding(top = if (canGoBack) CloudSpec.barHeight else 0.dp).topFade(OnboardingChatSpec.fade).testTag(OnboardingChatTags.LIST),
                    contentPadding = PaddingValues(top = 8.dp, bottom = 16.dp),
                    // Grows from the bottom, by the input, as a chat does (Steve): a short transcript sits on the foot.
                    verticalArrangement = Arrangement.Bottom,
                ) {
                    items(rows, key = { it.key }) { row ->
                        Column_(Modifier.padding(top = row.gap)) {
                            when (row) {
                                is ChatRow.Message -> Bubble(row.role, row.text, bubbleMax, ink, sending = row.sending)
                                ChatRow.Typing -> Typing(ink)
                                ChatRow.Complete -> Box(Modifier.fillMaxWidth().padding(top = 6.dp), contentAlignment = Alignment.Center) {
                                    RoundButton(
                                        title = stringResource(R.string.cloud_chat_complete),
                                        onClick = onComplete,
                                        modifier = Modifier.widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max).testTag(OnboardingChatTags.COMPLETE),
                                        loading = state.completing,
                                    )
                                }
                                is ChatRow.Problem -> ProblemCapsule(row.problem, ink, onRetry)
                            }
                        }
                    }
                }
            }
            when (val input = state.shownInput) {
                is ChatInput.Text -> Column_(Modifier.padding(bottom = 12.dp)) {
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
                is ChatInput.Options -> Column_(Modifier.padding(bottom = 12.dp)) {
                    Column(Modifier.fillMaxWidth().testTag(OnboardingChatTags.OPTIONS), verticalArrangement = Arrangement.spacedBy(OnboardingChatSpec.optionGap)) {
                        input.options.forEach { option -> OptionRow(option.label, ink) { onPick(option) } }
                    }
                }
                ChatInput.None -> Unit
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

/** One centred stretch of Happy Cloud's column. */
@Composable
private fun Column_(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().then(modifier), contentAlignment = Alignment.TopCenter) {
        Box(Modifier.widthIn(max = OnboardingChatSpec.columnMaxWidth).fillMaxWidth().padding(horizontal = OnboardingChatSpec.inset)) { content() }
    }
}

/** One row of the transcript, with the room over it. */
private sealed interface ChatRow {
    val key: String
    val gap: Dp

    data class Message(override val key: String, val role: ChatRole, val text: String, val sending: Boolean, override val gap: Dp) : ChatRow

    data object Typing : ChatRow {
        override val key = "typing"
        override val gap = OnboardingChatSpec.gapTurn
    }

    data object Complete : ChatRow {
        override val key = "complete"
        override val gap = OnboardingChatSpec.gapTurn
    }

    data class Problem(val problem: ChatProblem) : ChatRow {
        override val key = "problem"
        override val gap = 10.dp
    }
}

private fun chatRows(state: OnboardingChatState): List<ChatRow> {
    val rows = ArrayList<ChatRow>()
    var last: ChatRole? = null
    fun gap(role: ChatRole) = when (last) {
        null -> 0.dp
        role -> OnboardingChatSpec.gapRun
        else -> OnboardingChatSpec.gapTurn
    }
    for (item in state.items) {
        rows += ChatRow.Message(item.id, item.role, item.text, sending = false, gap = gap(item.role))
        last = item.role
    }
    state.pending?.let { pending ->
        rows += ChatRow.Message("pending-${pending.key}", ChatRole.User, pending.label, sending = state.problem == null, gap = gap(ChatRole.User))
        last = ChatRole.User
    }
    if (state.status == ChatStatus.Working && state.problem != ChatProblem.Read) rows += ChatRow.Typing
    if (state.status == ChatStatus.Completable && state.pending == null) rows += ChatRow.Complete
    state.problem?.let { rows += ChatRow.Problem(it) }
    return rows
}

/** A message: the agent's frosted at the start, the person's filled with the ink at the end. */
@Composable
private fun Bubble(role: ChatRole, text: String, max: Dp, ink: Color, sending: Boolean) {
    val agent = role == ChatRole.Agent
    val shape = RoundedCornerShape(OnboardingChatSpec.radius)
    Box(Modifier.fillMaxWidth(), contentAlignment = if (agent) Alignment.CenterStart else Alignment.CenterEnd) {
        Box(
            Modifier
                .widthIn(max = max)
                .alpha(if (sending) 0.6f else 1f)
                .then(if (agent) Modifier.glass(shape) else Modifier.clip(shape).background(ink))
                .padding(horizontal = OnboardingChatSpec.paddingHorizontal, vertical = OnboardingChatSpec.paddingVertical),
        ) {
            if (agent) {
                // The gradient's ink, as every Cloud step's words.
                WithHappyColors(HappyTheme.colors.copy(text = ink)) { MarkdownView(chatMarkdown(text)) }
            } else {
                Text(text, style = OnboardingChatSpec.text, color = inverse(ink))
            }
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

/** The agent at work: three dots pulsing in turn in a glass bubble. */
@Composable
private fun Typing(ink: Color) {
    val still = rememberReduceMotion()
    val transition = rememberInfiniteTransition(label = "typing")
    val label = stringResource(R.string.cloud_chat_typing)
    Row(
        Modifier
            .testTag(OnboardingChatTags.TYPING)
            .semantics { contentDescription = label }
            .glass(RoundedCornerShape(OnboardingChatSpec.radius))
            .padding(horizontal = 18.dp, vertical = 18.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        repeat(3) { index ->
            val pulse by transition.animateFloat(
                initialValue = 0.25f,
                targetValue = 0.9f,
                animationSpec = infiniteRepeatable(tween(520), RepeatMode.Reverse, StartOffset(index * 170)),
                label = "dot$index",
            )
            Box(Modifier.size(OnboardingChatSpec.dot).clip(CircleShape).background(ink.copy(alpha = if (still) 0.5f else pulse)))
        }
    }
}

/** The text input: a glass capsule holding the field and, at its end, the ink's send circle. */
@Composable
private fun TextInput(draft: String, placeholder: String, ink: Color, onDraft: (String) -> Unit, onSend: () -> Unit) {
    val ready = draft.isNotBlank()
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

/** What didn't go through, in a glass capsule; with Try again, the whole capsule tries again. */
@Composable
private fun ProblemCapsule(problem: ChatProblem, ink: Color, onRetry: () -> Unit) {
    val words = stringResource(
        when (problem) {
            ChatProblem.Read -> R.string.cloud_chat_read_failed
            ChatProblem.Send -> R.string.cloud_chat_send_failed
            ChatProblem.Complete -> R.string.cloud_chat_complete_failed
            ChatProblem.Limited -> R.string.cloud_chat_limited
        },
    )
    val retries = problem != ChatProblem.Limited
    Box(
        Modifier.fillMaxWidth().testTag(OnboardingChatTags.PROBLEM),
        contentAlignment = if (problem == ChatProblem.Send) Alignment.CenterEnd else Alignment.Center,
    ) {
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
