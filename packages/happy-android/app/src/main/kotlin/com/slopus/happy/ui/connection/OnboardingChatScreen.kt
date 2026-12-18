package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.slopus.happy.R
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.MarkdownSpan
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatSetup
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.conversation.Activity
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.genui.connection
import com.slopus.happy.ui.components.PortraitOnPhone
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import java.time.Instant

/** Poll only while this server’s page is resumed. A rotation keeps its answer and model. */
@Composable
internal fun OnboardingChatPage(track: @Composable (ChatAvatar) -> Unit, api: OnboardingChatApi, server: CloudServer, onCompleted: (CloudServer, ChatSetup?) -> Unit, onBack: () -> Unit, canGoBack: Boolean) {
    val context = LocalContext.current.applicationContext
    val model = viewModel(key = "onboarding-chat-${server.id}") {
        OnboardingChatModel(api, server.id, PrefsPendingAnswers(context.getSharedPreferences(PrefsPendingAnswers.PREFS, android.content.Context.MODE_PRIVATE)))
    }
    LifecycleResumeEffect(model) {
        model.show()
        onPauseOrDispose { model.hide() }
    }
    val state by model.state.collectAsStateWithLifecycle()
    state.avatar?.let { track(it) }
    OnboardingChatScreen(
        state = state,
        onSend = model::send,
        onPick = model::pick,
        onComplete = { offer, action -> model.complete(offer, action, onCompleted) },
        onRetry = { model.retry(onCompleted) },
        onBack = onBack,
        canGoBack = canGoBack,
    )
}

/** Use regular agent Markdown, without allowing content to load remote resources, offer
 * buttons or open links. The only interactive rows are typed input and scoped Gen UI. */
private fun safeProse(blocks: List<MarkdownBlock>): List<MarkdownBlock> {
    fun clean(content: List<MarkdownSpan>) = content.map { it.copy(url = null, button = false) }
    fun plain(words: String) = MarkdownBlock.Text(listOf(MarkdownSpan(emptySet(), words)))
    return blocks.map { block ->
        when (block) {
            is MarkdownBlock.Text -> block.copy(content = clean(block.content))
            is MarkdownBlock.Header -> block.copy(content = clean(block.content))
            is MarkdownBlock.Quote -> block.copy(blocks = safeProse(block.blocks))
            is MarkdownBlock.BulletList -> block.copy(items = block.items.map { it.copy(spans = clean(it.spans)) })
            is MarkdownBlock.NumberedList -> block.copy(items = block.items.map { it.copy(spans = clean(it.spans)) })
            is MarkdownBlock.Table -> block.copy(headers = block.headers.map(::clean), rows = block.rows.map { it.map(::clean) })
            is MarkdownBlock.Image -> plain(block.alt)
            is MarkdownBlock.Buttons -> MarkdownBlock.Text(clean(block.links))
            is MarkdownBlock.Options -> plain(block.items.joinToString("\n"))
            is MarkdownBlock.Mermaid -> MarkdownBlock.CodeBlock(null, block.content)
            is MarkdownBlock.CodeBlock, MarkdownBlock.HorizontalRule -> block
        }
    }
}

internal fun OnboardingChatState.rows(): List<ConversationRow> = buildList {
    fun words(text: String) = listOf(MarkdownBlock.Text(listOf(MarkdownSpan(emptySet(), text))))
    pending?.let { answer ->
        add(ConversationRow.User("pending:${answer.replyTo}", answer.replyTo, answer.label, words(answer.label), emptyList(), Delivery.Sending, opened = true))
    }
    for (item in items.asReversed()) {
        val key = "chat:${item.id}"
        when (item.role) {
            ChatRole.Agent -> add(ConversationRow.Text(key, item.text, safeProse(parseMessageMarkdown(item.text))))
            ChatRole.User -> add(ConversationRow.User(key, item.id, item.text, words(item.text), emptyList(), Delivery.Sent,
                createdAt = runCatching { Instant.parse(item.createdAt).toEpochMilli() }.getOrDefault(0L), opened = true))
        }
    }
}

/**
 * The agent chat’s glass bar, transcript, send flight and composer. Options and the final
 * suggestions scroll with the last message, 16 dp in, above the ordinary Complete button.
 * A completed conversation from External has only the transcript and back navigation.
 */
@Composable
internal fun OnboardingChatScreen(
    state: OnboardingChatState,
    onSend: (String, String) -> Boolean = { _, _ -> false },
    onPick: (String, ChatOption) -> Unit = { _, _ -> },
    onComplete: (String?, ChatSetup?) -> Unit = { _, _ -> },
    onRetry: () -> Unit,
    onBack: () -> Unit,
    canGoBack: Boolean = false,
    history: Boolean = false,
) {
    if (!history) {
        PortraitOnPhone()
        // The Cloud flow has somewhere to go back to only on an account with other servers.
        BackHandler { if (canGoBack) onBack() }
    }
    val replyTo = state.composerReplyTo.takeUnless { history }
    val input = state.shownInput as? ChatInput.Text
    val rows = remember(state.items, state.pending) { state.rows() }
    ConversationScreen(
        state = ConversationState(
            knownTitle = stringResource(R.string.cloud_chat_team), created = true, loaded = true, rows = rows,
            activity = Activity.Working.takeIf { !history && state.status == ChatStatus.Working && state.problem == null },
            syncing = state.reconnecting,
            draftArrivals = state.items.size,
        ),
        actions = ConversationScreenActions(onBack = onBack, onSend = { words, _ ->
            replyTo != null && onSend(replyTo, words)
        }),
        external = true,
        agentFace = if (state.avatar == null && state.items.isEmpty()) null else ({ HappyTeamFace(state.avatar ?: ChatAvatar.Founder) }),
        showsBack = history || canGoBack,
        showsComposer = replyTo != null,
        placeholder = input?.placeholder ?: stringResource(R.string.session_input_placeholder),
        footer = { InterviewControls(state, history, onPick, onComplete, onRetry) },
    )
}

@Composable
internal fun HappyTeamFace(avatar: ChatAvatar) {
    val image = if (avatar == ChatAvatar.Happy) R.drawable.chief_of_staff else R.drawable.happy_team
    Image(painterResource(image), contentDescription = null, modifier = Modifier.size(28.dp).clip(CircleShape).testTag("happy-team-face"))
}

/** The footer is part of the transcript, so long translated options fit even on a small phone. */
@Composable
private fun InterviewControls(state: OnboardingChatState, history: Boolean, onPick: (String, ChatOption) -> Unit, onComplete: (String?, ChatSetup?) -> Unit, onRetry: () -> Unit) {
    Column(Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val input = state.shownInput
        if (!history && input is ChatInput.Options && state.awaiting != null) {
            val awaiting = state.awaiting
            // Choice group keys start over for every question, even for identical documents.
            androidx.compose.runtime.key(awaiting) {
                val question = state.questionUi?.takeIf { it.awaiting == awaiting }
                if (question == null) {
                    for (option in input.options) TextButton(onClick = { onPick(awaiting, option) }) { Text(option.label) }
                } else {
                    GenUiView(question.document, inset = 0.dp, framed = true, host = GenUiHost(
                        supports = question::permits,
                        onAction = { key, action -> question.option(key, action)?.let { onPick(awaiting, it) } },
                    ))
                }
            }
        }
        if (!history && (state.status == ChatStatus.Completable || state.status == ChatStatus.Completed) && state.pending == null) {
            val offer = state.items.lastOrNull()?.id
            val document = state.setupUi
            if (document != null && state.status == ChatStatus.Completable && state.items.lastOrNull()?.role == ChatRole.Agent) {
                GenUiView(document, inset = 0.dp, framed = true, host = GenUiHost(
                    supports = { action -> !state.completing && ChatSetup.entries.any { it.action == action } },
                    onAction = { key, action -> if (!state.completing) document.connection(key, action)?.let { onComplete(offer, it) } },
                ))
            }
            TextButton(onClick = { onComplete(offer, null) }, enabled = !state.completing, modifier = Modifier.testTag("onboarding-chat-complete")) {
                if (state.completing) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                else Text(stringResource(if (document != null) R.string.cloud_onboarding_skip else R.string.cloud_chat_complete))
            }
        }
        state.problem?.let { problem ->
            Text(stringResource(when (problem) {
                ChatProblem.Read -> R.string.cloud_chat_read_failed
                ChatProblem.Complete -> R.string.cloud_chat_complete_failed
                ChatProblem.Limited -> R.string.cloud_chat_limited
                ChatProblem.Invalid -> R.string.cloud_chat_invalid
                ChatProblem.Gone -> R.string.cloud_chat_gone
                ChatProblem.TooLong -> R.string.cloud_chat_too_long
            }), color = HappyTheme.colors.textDestructive)
            if (problem == ChatProblem.Read || problem == ChatProblem.Complete) {
                TextButton(onClick = onRetry) { Text(stringResource(R.string.common_retry)) }
            }
        }
    }
}
