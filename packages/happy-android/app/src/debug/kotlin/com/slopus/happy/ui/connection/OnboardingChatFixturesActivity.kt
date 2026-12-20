package com.slopus.happy.ui.connection

import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatFallback
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.OnboardingChatException
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Debug builds only: Happy Cloud's onboarding chat over an in-memory chat
 * ([FakeOnboardingChat], the contract's answers), through the real model
 * and screen. `--es chat <state>`: `walk` (the default: the agent types,
 * then asks the server's name, then what it is for, then offers Complete),
 * `text`, `working`, `options`, `none` (waiting, no input), `completable`,
 * `error` (an answer that fails to reach the server four times, retried by
 * itself, "Reconnecting…" from the third), `invalid` (an answer refused
 * for good, `422`), `readerror` (the transcript refused once, Try again
 * reading it), `fallback` (the agent fails after the person's first answer:
 * Something went wrong, with Continue manually) and `unavailable` (the chat
 * off, `409`: the same row under the problem). `--ez back true`: the account has other servers, so the chat
 * has its back. The answer on its way is kept in its own prefs, cleared at
 * each start. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.OnboardingChatFixturesActivity --es chat text`.
 */
class OnboardingChatFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra("chat") ?: "walk"
        val prefs = getSharedPreferences("happy-onboarding-chat-fixture", MODE_PRIVATE)
        if (savedInstanceState == null) prefs.edit().clear().apply()
        setContent {
            HappyTheme {
                val model = viewModel { OnboardingChatModel(FakeOnboardingChat(scene), FakeOnboardingChat.SERVER.id, PrefsPendingAnswers(prefs)) }
                LifecycleResumeEffect(model) {
                    model.show()
                    onPauseOrDispose { model.hide() }
                }
                val state by model.state.collectAsStateWithLifecycle()
                LaunchedEffect(Unit) {
                    if (scene == "error" || scene == "invalid") {
                        model.state.first { it.awaiting != null }
                        model.send("Let's call it acme")
                    }
                }
                val done = { named: CloudServer -> Toast.makeText(this, "Completed: @${named.name}", Toast.LENGTH_LONG).show() }
                OnboardingChatScreen(
                    state = state,
                    onSend = model::send,
                    onPick = { model.pick(it.id, it.label) },
                    onComplete = { model.complete(done) },
                    onRetry = { model.retry(done) },
                    onBack = ::finish,
                    canGoBack = intent.getBooleanExtra("back", false),
                    onContinue = { model.continueManually(FakeOnboardingChat.SERVER, done) },
                )
            }
        }
    }
}

/** The onboarding chat's API in memory, opening on [scene]: each read waits (up to its `wait`) for the next change, as the server's does. */
internal class FakeOnboardingChat(private val scene: String) : OnboardingChatApi {
    private data class Chat(val status: ChatStatus, val items: List<ChatItem>, val input: ChatInput) {
        /** The agent item the input answers: the last one, while waiting. */
        val awaiting: String? get() = items.lastOrNull { it.role == ChatRole.Agent }?.id?.takeIf { status == ChatStatus.Waiting }
    }

    private val chat = MutableStateFlow(start(scene))
    private var sendFailures = if (scene == "error") 4 else 0
    /** `lost`: the first answer is taken, then its response fails as a 503 would. */
    private var losesResponse = scene == "lost"
    private var readRefusals = if (scene == "readerror") 1 else 0
    /** Answers taken, by the item they answered: the same body again gets the same item. */
    private val taken = mutableMapOf<String, ChatItem>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    init {
        // The opening: the agent types, then speaks first.
        if (scene == "walk") scope.launch {
            delay(1600)
            chat.value = Chat(ChatStatus.Waiting, listOf(item(ChatRole.Agent, HELLO, null, 0)), ChatInput.Text("e.g. acme"))
        }
    }

    override suspend fun create(): CloudServer = SERVER

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        delay(250)
        if (readRefusals > 0) {
            readRefusals--
            throw CloudException(CloudException.Reason.Failed)
        }
        if (scene == "unavailable") throw OnboardingChatException(OnboardingChatException.Reason.Unavailable)
        val seen = after?.substringBefore('/')?.toIntOrNull() ?: 0
        val status = after?.substringAfter('/', "")
        val now = withTimeoutOrNull(wait * 1000L) { chat.first { after == null || it.items.size > seen || it.status.name != status } } ?: chat.value
        return answer(now, seen)
    }

    override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
        delay(500)
        if (sendFailures > 0) {
            sendFailures--
            throw CloudException(CloudException.Reason.Unreachable)
        }
        if (scene == "invalid") throw OnboardingChatException(OnboardingChatException.Reason.InvalidAnswer)
        taken[replyTo]?.let { return ChatAnswer(answer(chat.value, 0), ChatOutcome.Accepted(it)) }
        val current = chat.value
        if (current.items.none { it.id == replyTo }) throw OnboardingChatException(OnboardingChatException.Reason.UnknownMessage)
        if (current.awaiting != replyTo) return ChatAnswer(answer(current, 0), ChatOutcome.Superseded)
        val text = when (message) {
            is ChatMessage.Text -> message.text
            is ChatMessage.Option -> (current.input as? ChatInput.Options)?.options?.firstOrNull { it.id == message.id }?.label
                ?: throw OnboardingChatException(OnboardingChatException.Reason.InvalidAnswer)
        }
        val user = item(ChatRole.User, text, (message as? ChatMessage.Option)?.id, current.items.size, replyTo)
        taken[replyTo] = user
        chat.value = Chat(ChatStatus.Working, current.items + user, ChatInput.None)
        reply(current.items.size + 1)
        if (losesResponse) {
            losesResponse = false
            throw CloudException(CloudException.Reason.Unreachable)
        }
        return ChatAnswer(answer(chat.value, 0), ChatOutcome.Accepted(user))
    }

    override suspend fun continueManually(server: String): CloudServer {
        delay(800)
        chat.value = chat.value.copy(status = ChatStatus.Completed)
        return SERVER.copy(name = "acme", url = "https://acme.happy-clusters.com/", displayName = "Acme", onboardingChatOpen = false)
    }

    override suspend fun complete(server: String): CloudServer {
        delay(800)
        if (chat.value.status != ChatStatus.Completable && chat.value.status != ChatStatus.Completed) throw CloudException(CloudException.Reason.Failed)
        chat.value = chat.value.copy(status = ChatStatus.Completed)
        return SERVER.copy(name = "acme", url = "https://acme.happy-clusters.com/", displayName = "Acme", onboardingChatOpen = false)
    }

    /** The agent's next turn, a moment after the person's [count]th item: what the server is for after its name, then Complete. */
    private fun reply(count: Int) {
        scope.launch {
            delay(2200)
            val current = chat.value
            chat.value = if (count <= 2) {
                Chat(ChatStatus.Waiting, current.items + item(ChatRole.Agent, PURPOSE, null, current.items.size), ChatInput.Options(OPTIONS))
            } else {
                Chat(ChatStatus.Completable, current.items + item(ChatRole.Agent, DONE, null, current.items.size), ChatInput.None)
            }
        }
    }

    private fun answer(chat: Chat, seen: Int) = OnboardingChat(
        status = chat.status,
        items = chat.items.drop(seen),
        input = if (chat.status == ChatStatus.Waiting) chat.input else ChatInput.None,
        server = SERVER,
        cursor = "${chat.items.size}/${chat.status.name}",
        awaiting = chat.awaiting,
        // `fallback`: the agent failed while working on its next turn.
        fallback = ChatFallback.AgentFailed.takeIf { scene == "fallback" },
    )

    companion object {
        val SERVER = CloudServer(id = "srv-chat", name = "new-k3m7q2xz4w5n6p8r2t3v4y5a7b", url = "https://new-k3m7q2xz4w5n6p8r2t3v4y5a7b.happy-clusters.com/", onboardingChatOpen = true)

        private const val HELLO = "Hi! I'm **Happy**, and I'll get your server ready in a minute.\n\nFirst, what should we call it? This becomes its address, like *acme*.happy-clusters.com."
        private const val NAME = "Let's call it acme"
        private const val PURPOSE = "Great, **acme** is free. What will your team mostly use Happy for?"
        private const val DONE = "You're all set:\n\n- Server: **acme**\n- Address: [acme.happy-clusters.com](https://acme.happy-clusters.com)\n- Set up for *building software*\n\nTap **Complete** and I'll open it for you."
        private val OPTIONS = listOf(ChatOption("code", "Building software"), ChatOption("research", "Research"), ChatOption("ops", "Operations"), ChatOption("other", "Something else"))

        private fun item(role: ChatRole, text: String, option: String?, index: Int, replyTo: String? = null) =
            ChatItem("i$index", role, text, option, "2026-12-17T09:${10 + index}:00Z", replyTo)

        private fun start(scene: String): Chat {
            val hello = item(ChatRole.Agent, HELLO, null, 0)
            val named = listOf(hello, item(ChatRole.User, NAME, null, 1))
            val purposed = named + item(ChatRole.Agent, PURPOSE, null, 2)
            val picked = purposed + item(ChatRole.User, "Building software", "code", 3)
            return when (scene) {
                "walk" -> Chat(ChatStatus.Working, emptyList(), ChatInput.None)
                "working", "fallback" -> Chat(ChatStatus.Working, named, ChatInput.None)
                "options" -> Chat(ChatStatus.Waiting, purposed, ChatInput.Options(OPTIONS))
                "none" -> Chat(ChatStatus.Waiting, purposed, ChatInput.None)
                "completable" -> Chat(ChatStatus.Completable, picked + item(ChatRole.Agent, DONE, null, 4), ChatInput.None)
                else -> Chat(ChatStatus.Waiting, listOf(hello), ChatInput.Text("e.g. acme"))
            }
        }
    }
}
