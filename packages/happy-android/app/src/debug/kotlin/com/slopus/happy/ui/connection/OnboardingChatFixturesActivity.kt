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
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatStepResult
import com.slopus.happy.ui.theme.ThemePreference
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
 * for good, `422`) and `readerror` (the transcript refused once, Try again
 * reading it). `--ez back true`: the account has other servers, so the chat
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
            val fixture = viewModel { ChatFixture(scene, intent, { assets.open("onboarding/chat-phone.json").bufferedReader().use { it.readText() } }, PrefsPendingAnswers(prefs)) }
            val model = fixture.model
            val look by (fixture.host?.look ?: fixture.look).collectAsStateWithLifecycle()
            val preference = when (look) {
                "light" -> ThemePreference.Light
                "dark" -> ThemePreference.Dark
                else -> ThemePreference.Adaptive
            }
            HappyTheme(preference = preference) {
                // The bars' glyphs for the look shown, as the app's own activity sets them.
                val dark = HappyTheme.colors.dark
                LaunchedEffect(dark) {
                    androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).let {
                        it.isAppearanceLightStatusBars = !dark
                        it.isAppearanceLightNavigationBars = !dark
                    }
                }
                LifecycleResumeEffect(model) {
                    model.show()
                    onPauseOrDispose { model.hide() }
                }
                val state by model.state.collectAsStateWithLifecycle()
                val done = { named: CloudServer -> Toast.makeText(this, "Completed: @${named.name}", Toast.LENGTH_LONG).show() }
                LaunchedEffect(Unit) {
                    if (scene == "error" || scene == "invalid") {
                        model.state.first { it.awaiting != null }
                        model.send("Let's call it acme")
                    }
                    if (intent.getBooleanExtra("auto", false)) fixture.play(done)
                    intent.getStringExtra("type")?.let { words ->
                        model.state.first { it.textReplyTo != null }
                        delay(600)
                        model.send(words)
                    }
                }
                OnboardingChatScreen(
                    state = state,
                    onSend = model::send,
                    onPick = { model.pick(it.id, it.label) },
                    onComplete = { model.complete(done) },
                    onRetry = { model.retry(done) },
                    onBack = ::finish,
                    canGoBack = intent.getBooleanExtra("back", false),
                    steps = fixture.host,
                )
            }
        }
    }
}

/**
 * One fixture's chat, model and steps, kept over a rotation. Beside the scenes above:
 * `phone`, the recorded interview ([ScriptedOnboardingChat]) with its setup steps played by
 * [ScriptStepHost] (`--ei upTo n` opens with n of its lines said, `--el pace ms` is the agent's
 * time over a turn, `--ez auto true` plays the person's lines too, logging `TOUR SHOT nn-what`
 * at each place worth a picture); `card`, one step's card under its message
 * (`--es card computer|inference|github|gitlab|plugins|teammates|other`,
 * `--es phase pending|working|waiting|done|skipped`, `--ez required true`); and `theme`, the
 * theme input. Everywhere `--es theme light|dark` is the look it opens in, `--es avatar
 * happy|none` the face, and `--es type "words"` sends words once the field takes them.
 */
internal class ChatFixture(scene: String, intent: android.content.Intent, recording: () -> String, answers: PendingAnswers) : ViewModel() {
    val look = MutableStateFlow(intent.getStringExtra("theme") ?: "system")
    private val avatar = when (intent.getStringExtra("avatar")) {
        "happy" -> ChatAvatar.Happy
        "none" -> null
        else -> ChatAvatar.Founder
    }
    private val script = if (scene == "phone") {
        ScriptedOnboardingChat(recording(), intent.getLongExtra("pace", 1500), avatar, intent.getIntExtra("upTo", 0))
    } else {
        null
    }
    private val card = if (scene == "card") CardScene(intent.getStringExtra("card") ?: "computer", intent.getStringExtra("phase") ?: "pending", intent.getBooleanExtra("required", false), avatar) else null
    val host: ScriptStepHost? = when {
        script != null -> ScriptStepHost(viewModelScope, look.value, working = intent.getLongExtra("stepWorking", 1800), waits = intent.getLongExtra("stepWaits", 2600)) { step, skipped ->
            script.finishStep(step, skipped)
        }
        card != null -> ScriptStepHost(viewModelScope, look.value, holds = true).also { it.live.value = card.live }
        scene == "theme" -> ScriptStepHost(viewModelScope, look.value)
        else -> null
    }
    private val api: OnboardingChatApi = script ?: card ?: if (scene == "theme") CardScene.theme(avatar) else FakeOnboardingChat(scene)
    val model = OnboardingChatModel(api, FakeOnboardingChat.SERVER.id, answers)

    /** Plays the person's lines of the recording, as someone would: a moment to read, then the answer. */
    suspend fun play(done: (CloudServer) -> Unit) {
        val script = script ?: return
        val host = host ?: return
        var shot = 0
        suspend fun shoot(what: String, settle: Long = 1100) {
            delay(settle)
            android.util.Log.i("ChatTour", "TOUR SHOT %02d-%s".format(++shot, what))
            delay(1500)
        }
        suspend fun settled() = model.state.first { it.status != ChatStatus.Working && it.pending == null && it.items.isNotEmpty() }
        while (true) {
            val state = settled()
            delay(250)
            if (model.state.value != state) continue
            if (state.status == ChatStatus.Completable) {
                shoot("completable")
                model.complete(done)
                shoot("completing", 300)
                return
            }
            val line = script.next ?: return
            val asked = state.input
            when {
                line.kind == "step" -> {
                    val card = setupCards(state.items).values.last { it.step == line.step && it.open }
                    shoot("${card.step}-pending")
                    host.perform(SetupStepAction.Primary, card)
                    shoot("${card.step}-working", 500)
                    if (card.kind == SetupStepCard.Kind.Computer) {
                        host.live.first { it[card.key]?.phase == SetupStepCard.Phase.Waiting }
                        shoot("${card.step}-waiting", 500)
                    }
                    model.state.first { s -> s.items.any { it.step?.id == card.step } }
                    shoot("${card.step}-done", 900)
                }
                asked is ChatInput.Theme -> {
                    shoot("theme")
                    val pick = asked.looks.first { it.id == "dark" }
                    host.show(pick)
                    shoot("theme-tried", 900)
                    host.keep(pick)
                    model.pick(pick.id, "Picked the ${pick.label} theme")
                    shoot("theme-picked", 400)
                }
                asked is ChatInput.Options && line.kind == "tap" -> {
                    shoot("asked")
                    val option = asked.options.firstOrNull { it.label == line.text } ?: asked.options.first()
                    model.pick(option.id, option.label)
                    shoot("answered", 400)
                }
                else -> {
                    shoot("typing")
                    model.send(line.text)
                    shoot("typed", 400)
                }
            }
        }
    }
}

/** One static chat for a picture: a message with its step's card in a given state, or the theme input. */
internal class CardScene private constructor(private val chat: OnboardingChat, val live: Map<String, SetupStepLive>) : OnboardingChatApi {
    constructor(card: String, phase: String, required: Boolean, avatar: ChatAvatar?) : this(scene(card, phase, avatar), live(card, phase, required))

    override suspend fun create(): CloudServer = FakeOnboardingChat.SERVER

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        if (after == null) return chat
        delay(wait * 1000L)
        return chat.copy(items = emptyList())
    }

    override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
        delay(400)
        val text = (message as? ChatMessage.Text)?.text ?: (message as ChatMessage.Option).id
        return ChatAnswer(chat.copy(items = emptyList()), ChatOutcome.Accepted(ChatItem("sent-${text.hashCode()}", ChatRole.User, text, null, "", replyTo)))
    }

    override suspend fun complete(server: String): CloudServer = FakeOnboardingChat.SERVER

    companion object {
        private val SAID = mapOf(
            "computer" to ("Get Happy Desktop on your computer and point this phone at the spinning H it shows. That signs Desktop in and pairs the computer." to "Paired Sam's MacBook Pro"),
            "inference" to ("Next, agents need an AI to run on: sign in with your ChatGPT account here and they'll use it." to "Signed in with ChatGPT Plus"),
            "github" to ("Connect GitHub and agents can open, review and update pull requests and issues for you." to "Connected GitHub as sam"),
            "gitlab" to ("Connect GitLab and agents can open and review merge requests for you." to "Connected GitLab as sam"),
            "plugins" to ("Agents can also use the services you work with. Connect the ones you want." to "Connected Vercel and Stripe"),
            "teammates" to ("If others will work with you, send them an invite." to "Invited 2 people"),
            "other" to ("One more step is set up outside the chat." to ""),
        )

        private fun gate(card: String) = when (card) {
            "github", "gitlab" -> "plugins" to card
            "other" -> "payment" to null
            else -> card to null
        }

        private fun live(card: String, phase: String, required: Boolean): Map<String, SetupStepLive> {
            val (step, focus) = gate(card)
            val now = when (phase) {
                "working" -> SetupStepCard.Phase.Working
                "waiting" -> SetupStepCard.Phase.Waiting
                else -> SetupStepCard.Phase.Pending
            }
            return mapOf((focus?.let { "$step:$it" } ?: step) to SetupStepLive(now, required))
        }

        private fun scene(card: String, phase: String, avatar: ChatAvatar?): OnboardingChat {
            val (step, focus) = gate(card)
            val (said, came) = SAID.getValue(card)
            val items = buildList {
                add(ChatItem("a0", ChatRole.Agent, said, null, "", offersStep = step, offersFocus = focus))
                if (phase == "done" || phase == "skipped") {
                    add(ChatItem("u0", ChatRole.User, if (phase == "done") came else "Skipped", null, "", "a0", step = ChatStepResult(step, skipped = phase == "skipped")))
                }
            }
            val over = phase == "done" || phase == "skipped"
            return OnboardingChat(
                if (over) ChatStatus.Working else ChatStatus.Waiting, items, if (over) ChatInput.None else ChatInput.Step(step, focus), FakeOnboardingChat.SERVER,
                "1", "a0".takeUnless { over }, textOpen = true, avatar = avatar,
            )
        }

        fun theme(avatar: ChatAvatar?) = CardScene(
            OnboardingChat(
                ChatStatus.Waiting, listOf(ChatItem("a0", ChatRole.Agent, "GitHub is connected. Pick a look for Happy.", null, "")), ChatInput.Theme(ChatLook.STANDARD),
                FakeOnboardingChat.SERVER, "1", "a0", textOpen = true, avatar = avatar,
            ),
            emptyMap(),
        )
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
                "working" -> Chat(ChatStatus.Working, named, ChatInput.None)
                "options" -> Chat(ChatStatus.Waiting, purposed, ChatInput.Options(OPTIONS))
                "none" -> Chat(ChatStatus.Waiting, purposed, ChatInput.None)
                "completable" -> Chat(ChatStatus.Completable, picked + item(ChatRole.Agent, DONE, null, 4), ChatInput.None)
                else -> Chat(ChatStatus.Waiting, listOf(hello), ChatInput.Text("e.g. acme"))
            }
        }
    }
}
