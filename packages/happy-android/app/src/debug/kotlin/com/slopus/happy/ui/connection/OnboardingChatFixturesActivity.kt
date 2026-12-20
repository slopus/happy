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
import com.slopus.happy.connection.ChatAttachment
import com.slopus.happy.connection.ChatImage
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
 * reading it). Onboarding chat v2 (a server with the setup steps, the Happy face): `multi` (several to tick, then
 * Continue, with words beside them), `media` (a picture, a recording and a link under the agent's words), `avatar`
 * (the Chief of Staff's face to pick, picture tiles over Try again and Skip) and `terms` (Complete under the terms of
 * use, a page and a PDF that open in the app). Their media is the app's own pictures and recording, served by digest
 * as the chat's media route would. `--ez back true`: the account has other servers, so the chat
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
                val fake = androidx.compose.runtime.remember { FakeOnboardingChat(scene, FixtureMedia(applicationContext)) }
                val model = viewModel { OnboardingChatModel(fake, FakeOnboardingChat.SERVER.id, PrefsPendingAnswers(prefs)) }
                val media = androidx.compose.runtime.remember {
                    ChatMedia(
                        load = { image -> image.media?.let { fake.media(FakeOnboardingChat.SERVER.id, it) } },
                        fetch = { url -> if (isPdf(url)) FixtureMedia.pdf() else ChatMedia.download(url) },
                    )
                }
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
                    onPickAll = model::pickAll,
                    media = media,
                    onComplete = { model.complete(done) },
                    onRetry = { model.retry(done) },
                    onBack = ::finish,
                    canGoBack = intent.getBooleanExtra("back", false),
                )
            }
        }
    }
}

/** The onboarding chat's API in memory, opening on [scene]: each read waits (up to its `wait`) for the next change, as the server's does. */
internal class FakeOnboardingChat(private val scene: String, private val files: FixtureMedia? = null) : OnboardingChatApi {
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
            // The labels in the options' order, as the server writes them.
            is ChatMessage.Options -> (current.input as? ChatInput.Options)?.options?.filter { it.id in message.ids }?.takeIf { it.isNotEmpty() }?.joinToString(", ") { it.label }
                ?: throw OnboardingChatException(OnboardingChatException.Reason.InvalidAnswer)
        }
        val user = item(ChatRole.User, text, (message as? ChatMessage.Option)?.id, current.items.size, replyTo)
            .copy(optionIds = (message as? ChatMessage.Options)?.ids.orEmpty())
        taken[replyTo] = user
        chat.value = Chat(ChatStatus.Working, current.items + user, ChatInput.None)
        reply(current.items.size + 1)
        if (losesResponse) {
            losesResponse = false
            throw CloudException(CloudException.Reason.Unreachable)
        }
        return ChatAnswer(answer(chat.value, 0), ChatOutcome.Accepted(user))
    }

    override suspend fun media(server: String, digest: String): ByteArray? {
        delay(300)
        return files?.bytes(digest)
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
        // Onboarding chat v2's scenes are a server with the setup steps: the steady page, the face, words beside options.
        textOpen = scene in V2 && chat.status == ChatStatus.Waiting && (chat.input as? ChatInput.Options)?.placeholder != null || chat.input is ChatInput.Text,
        steady = scene in V2,
        avatar = com.slopus.happy.connection.ChatAvatar.Happy.takeIf { scene in V2 },
    )

    companion object {
        val SERVER = CloudServer(id = "srv-chat", name = "new-k3m7q2xz4w5n6p8r2t3v4y5a7b", url = "https://new-k3m7q2xz4w5n6p8r2t3v4y5a7b.happy-clusters.com/", onboardingChatOpen = true)

        private const val HELLO = "Hi! I'm **Happy**, and I'll get your server ready in a minute.\n\nFirst, what should we call it? This becomes its address, like *acme*.happy-clusters.com."
        private const val NAME = "Let's call it acme"
        private const val PURPOSE = "Great, **acme** is free. What will your team mostly use Happy for?"
        private const val DONE = "You're all set:\n\n- Server: **acme**\n- Address: [acme.happy-clusters.com](https://acme.happy-clusters.com)\n- Set up for *building software*\n\nTap **Complete** and I'll open it for you."
        private val OPTIONS = listOf(ChatOption("code", "Building software"), ChatOption("research", "Research"), ChatOption("ops", "Operations"), ChatOption("other", "Something else"))

        private fun item(role: ChatRole, text: String, option: String?, index: Int, replyTo: String? = null, attachments: List<ChatAttachment> = emptyList()) =
            ChatItem("i$index", role, text, option, "2026-12-17T09:${10 + index}:00Z", replyTo, attachments = attachments)

        private val V2 = setOf("multi", "media", "avatar", "terms")

        private const val USES = "Nice to meet you, Kirill. What will you mostly use Happy for? Pick any that fit."
        private val USE_OPTIONS = listOf(
            ChatOption("code", "Building software"), ChatOption("research", "Research"), ChatOption("ops", "Operations"),
            ChatOption("writing", "Writing and docs"), ChatOption("support", "Customer support"),
        )
        private const val LOOK = "Here's what a day with Happy looks like: agents working in the cloud, and your Chief of Staff keeping track of it all."
        private const val NAMED = "Call it Ada"
        private const val FACES = "**Ada** it is. I made a few faces for Ada. Pick the one you like, or I can try again."
        private val FACE_OPTIONS = listOf(
            ChatOption("calm", "Calm", ChatImage(null, FixtureMedia.CALM, "image/png", 512, 512)),
            ChatOption("bright", "Bright", ChatImage(null, FixtureMedia.BRIGHT, "image/png", 512, 512)),
            ChatOption("bold", "Bold", ChatImage(null, FixtureMedia.BOLD, "image/png", 512, 512)),
            ChatOption("again", "Try again"),
            ChatOption("skip", "Skip"),
        )
        private const val READY = "You're all set, Kirill. **Ada** will be waiting in your server.\n\nBy tapping **Complete** you agree to Happy's terms of use."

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
                "multi" -> Chat(ChatStatus.Waiting, named + item(ChatRole.Agent, USES, null, 2), ChatInput.Options(USE_OPTIONS, "Or say it in your own words", multiple = true))
                "media" -> Chat(
                    ChatStatus.Waiting,
                    picked + item(
                        ChatRole.Agent, LOOK, null, 4,
                        attachments = listOf(
                            ChatAttachment.Image(ChatImage(null, FixtureMedia.SHOT, "image/jpeg", 1280, 704)),
                            ChatAttachment.Video(ChatImage(null, FixtureMedia.VIDEO, "video/mp4")),
                            ChatAttachment.Link("https://happy.engineering/docs", "How Happy works"),
                        ),
                    ),
                    ChatInput.Text("Ask me anything"),
                )
                "avatar" -> Chat(ChatStatus.Waiting, picked + item(ChatRole.Agent, "What would you like to call your Chief of Staff?", null, 4) + item(ChatRole.User, NAMED, null, 5) + item(ChatRole.Agent, FACES, null, 6), ChatInput.Options(FACE_OPTIONS))
                "terms" -> Chat(
                    ChatStatus.Completable,
                    picked + item(
                        ChatRole.Agent, READY, null, 4,
                        attachments = listOf(
                            ChatAttachment.Link("https://happy.engineering/terms", "Terms of use"),
                            ChatAttachment.Link("https://happy.engineering/terms.pdf", "Terms of use (PDF)", file = true),
                        ),
                    ),
                    ChatInput.None,
                )
                else -> Chat(ChatStatus.Waiting, listOf(hello), ChatInput.Text("e.g. acme"))
            }
        }
    }
}

/**
 * The v2 scenes' media, by digest, as the chat's media route serves it: the app's own pictures (the faces are its
 * Chief of Staff's portrait in three tints) and its Chief of Staff's recording; a PDF made on the phone for the terms.
 */
internal class FixtureMedia(private val context: android.content.Context) {
    private val made = HashMap<String, ByteArray>()

    fun bytes(digest: String): ByteArray? = synchronized(made) {
        made.getOrPut(digest) {
            when (digest) {
                SHOT -> raw(com.slopus.happy.R.drawable.onboarding_tools_ship)
                VIDEO -> raw(com.slopus.happy.R.raw.chief_of_staff)
                CALM -> face(1f, 1f, 1f)
                BRIGHT -> face(1.25f, 1.0f, 0.7f)
                BOLD -> face(0.7f, 0.85f, 1.35f)
                else -> return null
            }
        }
    }

    private fun raw(id: Int) = context.resources.openRawResource(id).use { it.readBytes() }

    private fun face(r: Float, g: Float, b: Float): ByteArray {
        val portrait = android.graphics.BitmapFactory.decodeResource(context.resources, com.slopus.happy.R.drawable.chief_of_staff)
        val out = android.graphics.Bitmap.createBitmap(512, 512, android.graphics.Bitmap.Config.ARGB_8888)
        val paint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG).apply {
            colorFilter = android.graphics.ColorMatrixColorFilter(android.graphics.ColorMatrix().apply { setScale(r, g, b, 1f) })
        }
        android.graphics.Canvas(out).drawBitmap(portrait, null, android.graphics.Rect(0, 0, 512, 512), paint)
        return java.io.ByteArrayOutputStream().also { out.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    companion object {
        val SHOT = "a".repeat(64)
        val VIDEO = "b".repeat(64)
        val CALM = "c".repeat(64)
        val BRIGHT = "d".repeat(64)
        val BOLD = "e".repeat(64)

        /** A short terms of use as a PDF, as the file a `file` attachment names. */
        fun pdf(): ByteArray {
            val document = android.graphics.pdf.PdfDocument()
            val page = document.startPage(android.graphics.pdf.PdfDocument.PageInfo.Builder(595, 842, 1).create())
            val title = android.graphics.Paint().apply { textSize = 22f; isFakeBoldText = true }
            val body = android.graphics.Paint().apply { textSize = 12f }
            page.canvas.drawText("Happy Terms of Use", 56f, 90f, title)
            listOf(
                "1. These terms cover your use of Happy and Happy Cloud.",
                "2. You keep ownership of everything you and your agents create.",
                "3. Use Happy lawfully and respect other people's rights.",
                "4. We may update these terms; we will tell you when we do.",
            ).forEachIndexed { index, line -> page.canvas.drawText(line, 56f, 140f + index * 24f, body) }
            document.finishPage(page)
            return java.io.ByteArrayOutputStream().also { document.writeTo(it); document.close() }.toByteArray()
        }
    }
}
