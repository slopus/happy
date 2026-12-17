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
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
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
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Debug builds only: Happy Cloud's onboarding chat over an in-memory chat
 * ([FakeOnboardingChat], the contract's answers), through the real model
 * and screen. `--es chat <state>`: `walk` (the default: the agent asks the
 * server's name, then what it is for, then offers Complete), `working`,
 * `text`, `options`, `none` (waiting, no input), `completable`, `error`
 * (a message that didn't go through, Try again sending it with the same
 * key) and `readerror` (the transcript unreadable until Try again). `--ez back true`: the
 * account has other servers, so the chat has its back. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.OnboardingChatFixturesActivity --es chat text`.
 */
class OnboardingChatFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra("chat") ?: "walk"
        setContent {
            HappyTheme {
                val model = viewModel { OnboardingChatModel(FakeOnboardingChat(scene), FakeOnboardingChat.SERVER.id) }
                LifecycleResumeEffect(model) {
                    model.show()
                    onPauseOrDispose { model.hide() }
                }
                val state by model.state.collectAsStateWithLifecycle()
                LaunchedEffect(Unit) {
                    if (scene == "error") {
                        model.state.first { it.status == ChatStatus.Waiting }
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
                    onReturnedTaken = model::returnedTaken,
                    onBack = ::finish,
                    canGoBack = intent.getBooleanExtra("back", false),
                )
            }
        }
    }
}

/** The onboarding chat's API in memory, opening on [scene]: each read waits (up to its `wait`) for the next change, as the server's does. */
internal class FakeOnboardingChat(scene: String) : OnboardingChatApi {
    private data class Chat(val status: ChatStatus, val items: List<ChatItem>, val input: ChatInput)

    private val chat = MutableStateFlow(start(scene))
    private var sendFailures = if (scene == "error") 1 else 0
    private var readFailures = if (scene == "readerror") 1 else 0
    private val keys = mutableSetOf<String>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override suspend fun create(): CloudServer = SERVER

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        delay(300)
        if (readFailures > 0) {
            readFailures--
            throw CloudException(CloudException.Reason.Unreachable)
        }
        val seen = after?.toIntOrNull() ?: 0
        val now = withTimeoutOrNull(wait * 1000L) { chat.first { it.items.size > seen || seen == 0 } } ?: chat.value
        return answer(now, seen)
    }

    override suspend fun send(server: String, key: String, message: ChatMessage): OnboardingChat {
        delay(600)
        if (sendFailures > 0) {
            sendFailures--
            throw CloudException(CloudException.Reason.Unreachable)
        }
        val current = chat.value
        // The same key again: the message was taken already.
        if (key in keys) return answer(current, 0)
        if (current.status != ChatStatus.Waiting) throw OnboardingChatException(OnboardingChatException.Reason.NotWaiting)
        keys += key
        val text = when (message) {
            is ChatMessage.Text -> message.text
            is ChatMessage.Option -> (current.input as? ChatInput.Options)?.options?.firstOrNull { it.id == message.id }?.label ?: message.id
        }
        val user = item(ChatRole.User, text, (message as? ChatMessage.Option)?.id, current.items.size)
        chat.value = Chat(ChatStatus.Working, current.items + user, ChatInput.None)
        reply(current.items.size + 1)
        return answer(chat.value, 0)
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
            delay(1800)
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
        cursor = chat.items.size.toString(),
    )

    companion object {
        val SERVER = CloudServer(id = "srv-chat", name = "new-k3m7q2xz4w5n6p8r2t3v4y5a7b", url = "https://new-k3m7q2xz4w5n6p8r2t3v4y5a7b.happy-clusters.com/", onboardingChatOpen = true)

        private const val HELLO = "Hi! I'm **Happy**, and I'll get your server ready in a minute.\n\nFirst, what should we call it? This becomes its address, like *acme*.happy-clusters.com."
        private const val NAME = "Let's call it acme"
        private const val PURPOSE = "Great, **acme** is free. What will your team mostly use Happy for?"
        private const val DONE = "You're all set:\n\n- Server: **acme**\n- Address: [acme.happy-clusters.com](https://acme.happy-clusters.com)\n- Set up for *building software*\n\nTap **Complete** and I'll open it for you."
        private val OPTIONS = listOf(ChatOption("code", "Building software"), ChatOption("research", "Research"), ChatOption("ops", "Operations"), ChatOption("other", "Something else"))

        private fun item(role: ChatRole, text: String, option: String?, index: Int) =
            ChatItem("i$index", role, text, option, "2026-12-17T09:${10 + index}:00Z")

        private fun start(scene: String): Chat {
            val hello = item(ChatRole.Agent, HELLO, null, 0)
            val named = listOf(hello, item(ChatRole.User, NAME, null, 1))
            val purposed = named + item(ChatRole.Agent, PURPOSE, null, 2)
            val picked = purposed + item(ChatRole.User, "Building software", "code", 3)
            return when (scene) {
                "working" -> Chat(ChatStatus.Working, named, ChatInput.None)
                "options" -> Chat(ChatStatus.Waiting, purposed, ChatInput.Options(OPTIONS))
                "none" -> Chat(ChatStatus.Waiting, purposed, ChatInput.None)
                "completable" -> Chat(ChatStatus.Completable, picked + item(ChatRole.Agent, DONE, null, 4), ChatInput.None)
                else -> Chat(ChatStatus.Waiting, listOf(hello), ChatInput.Text("e.g. acme"))
            }
        }
    }
}
