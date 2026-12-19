package com.slopus.happy.ui.connection

import android.os.Bundle
import android.widget.Toast
import androidx.compose.ui.semantics.getOrNull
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
            fixture.rows = ::rowBounds
            fixture.write = ::write
            fixture.tapSend = ::tapSend
            fixture.density = resources.displayMetrics.density
            fixture.trace = intent.getBooleanExtra("trace", false)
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
                // Played by itself it is for a film: nothing of the fixture's own on screen at the end.
                val auto = intent.getBooleanExtra("auto", false)
                val done = { named: CloudServer -> if (!auto) Toast.makeText(this, "Completed: @${named.name}", Toast.LENGTH_LONG).show() }
                LaunchedEffect(Unit) {
                    if (scene == "error" || scene == "invalid") {
                        model.state.first { it.awaiting != null }
                        model.send("Let's call it acme")
                    }
                    if (auto) fixture.play(done)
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

    /**
     * Each transcript row's top and height in the window, by its key, as laid out and animated now
     * ([OnboardingChatTags.row]); and under `@options`, `@field` and `@face<n>` what the lane holds and the faces.
     */
    private fun rowBounds(): Map<String, Pair<Float, Float>> {
        fun roots(view: android.view.View): List<androidx.compose.ui.node.RootForTest> =
            listOfNotNull(view as? androidx.compose.ui.node.RootForTest) + ((view as? android.view.ViewGroup)?.let { group -> (0 until group.childCount).flatMap { roots(group.getChildAt(it)) } } ?: emptyList())
        val found = HashMap<String, Pair<Float, Float>>()
        var faces = 0
        fun walk(node: androidx.compose.ui.semantics.SemanticsNode) {
            val tag = node.config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.TestTag)
            val name = when {
                tag == null -> null
                tag.startsWith(ROW) -> tag.removePrefix(ROW)
                // Beside the rows: what the lane holds and the faces, `@` first so no row is taken for one.
                tag == OnboardingChatTags.OPTIONS || tag == SetupStepCardTags.THEMES -> "@options"
                tag == OnboardingChatTags.FIELD -> "@field"
                tag == SetupStepCardTags.FACE -> "@face${faces++}"
                else -> null
            }
            // Composed and not laid out yet, it is nowhere and no size: not on screen.
            if (name != null && node.size.height > 0) found[name] = node.positionInRoot.y to node.size.height.toFloat()
            node.children.forEach(::walk)
        }
        roots(window.decorView).forEach { walk(it.semanticsOwner.unmergedRootSemanticsNode) }
        return found
    }

    /** The first node tagged [tag], as on screen now. */
    private fun node(tag: String): androidx.compose.ui.semantics.SemanticsNode? {
        fun roots(view: android.view.View): List<androidx.compose.ui.node.RootForTest> =
            listOfNotNull(view as? androidx.compose.ui.node.RootForTest) + ((view as? android.view.ViewGroup)?.let { group -> (0 until group.childCount).flatMap { roots(group.getChildAt(it)) } } ?: emptyList())
        fun find(node: androidx.compose.ui.semantics.SemanticsNode): androidx.compose.ui.semantics.SemanticsNode? =
            if (node.config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.TestTag) == tag && node.size.height > 0) node else node.children.firstNotNullOfOrNull(::find)
        return roots(window.decorView).firstNotNullOfOrNull { find(it.semanticsOwner.unmergedRootSemanticsNode) }
    }

    /** Puts [words] in the field, as typing or pasting them does (the field's own set-text action). False with no field on screen. */
    private fun write(words: String): Boolean =
        node(OnboardingChatTags.FIELD)?.config?.getOrNull(androidx.compose.ui.semantics.SemanticsActions.SetText)?.action?.invoke(androidx.compose.ui.text.AnnotatedString(words)) == true

    /** Taps the field's send button. False where there is none to tap. */
    private fun tapSend(): Boolean =
        node(OnboardingChatTags.SEND)?.config?.getOrNull(androidx.compose.ui.semantics.SemanticsActions.OnClick)?.action?.invoke() == true

    private companion object {
        val ROW = OnboardingChatTags.row("")
    }
}

/**
 * One fixture's chat, model and steps, kept over a rotation. Beside the scenes above:
 * `phone`, the recorded interview ([ScriptedOnboardingChat]) with its setup steps played by
 * [ScriptStepHost] (`--ei upTo n` opens with n of its lines said, `--el pace ms` is the agent's
 * time over a turn, `--ez textOpen true` has every options input take words too, `--ez trace true` logs every frame's rows as
 * `TOUR`'s `TRACE` lines, `--ez auto true` plays the person's lines too, typed ones written into the field first and
 * sent with its button, logging `TOUR SHOT nn-what` at each place worth a picture, `TOUR HOLD` with how far anything
 * moved and `TOUR END` once Complete is tapped, with no toast); `card`, one step's card under its message
 * (`--es card computer|inference|github|gitlab|plugins|teammates|other`,
 * `--es phase pending|working|waiting|done|skipped|continued`, `--ez required true`); and `theme`, the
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
        ScriptedOnboardingChat(recording(), intent.getLongExtra("pace", 1500), avatar, intent.getIntExtra("upTo", 0), wordsToo = intent.getBooleanExtra("textOpen", false))
    } else {
        null
    }
    private val card = if (scene == "card") CardScene(intent.getStringExtra("card") ?: "computer", intent.getStringExtra("phase") ?: "pending", intent.getBooleanExtra("required", false), avatar) else null
    val host: ScriptStepHost? = when {
        script != null -> ScriptStepHost(viewModelScope, look.value, working = intent.getLongExtra("stepWorking", 1800), waits = intent.getLongExtra("stepWaits", 2600), failJoin = intent.getBooleanExtra("failJoin", false)) { step, skipped ->
            script.finishStep(step, skipped)
        }
        card != null -> ScriptStepHost(viewModelScope, look.value, holds = true, failJoin = intent.getBooleanExtra("failJoin", false)).also { it.live.value = card.live }
        scene == "theme" -> ScriptStepHost(viewModelScope, look.value)
        else -> null
    }
    private val api: OnboardingChatApi = script ?: card ?: if (scene == "theme") CardScene.theme(avatar) else FakeOnboardingChat(scene)
    val model = OnboardingChatModel(api, FakeOnboardingChat.SERVER.id, answers)

    /** Where each row of the transcript is in the window, by its key: its top and its height, in px. The activity's to give. */
    var rows: () -> Map<String, Pair<Float, Float>> = { emptyMap() }
    /** Puts words in the field on screen, and taps its send button: the activity's to do. False where there is none. */
    var write: (String) -> Boolean = { false }
    var tapSend: () -> Boolean = { false }
    var density = 1f
    var trace = false

    /**
     * Plays the person's lines of the recording, as someone would: a moment to read, then the answer. At each answer
     * and each change of a card it logs `TOUR HOLD <what>` with how far what was on screen went, in dp: `moved` the
     * transcript as a whole (0: nothing moved), `shift` any row against the others, `grew` any row's size, and `peak`
     * the furthest any row was from its place in any frame on the way; `dots` says the agent's dots were in by then.
     * A typed message is written into the field first, a letter at a time (a link at once, as pasted): `typing` is how
     * far that moved the transcript, the field growing a line. Sent, it is a new row, so `moved` is that row and
     * `beyond` anything more.
     */
    suspend fun play(done: (CloudServer) -> Unit) {
        val script = script ?: return
        val host = host ?: return
        var shot = 0
        var before = emptyMap<String, Pair<Float, Float>>()
        var peak = 0f
        var watching: kotlinx.coroutines.Job? = null
        fun transcript() = rows().filterKeys { !it.startsWith("@") }
        fun dp(px: Float) = "%.1f".format(px / density)
        fun watch() {
            before = transcript()
            peak = 0f
            watching?.cancel()
            watching = viewModelScope.launch {
                while (true) {
                    kotlinx.coroutines.android.awaitFrame()
                    val now = rows()
                    for ((key, was) in before) now[key]?.let { peak = maxOf(peak, kotlin.math.abs(it.first - was.first), kotlin.math.abs(it.second - was.second)) }
                }
            }
        }
        // The faces, the whole way, frame by frame: each stays where it is in its row, and for the half second after it
        // comes its row's foot stays where it came. One that came from anywhere else would show here as `face`.
        var travel = 0f
        var seen = 0
        val faces = viewModelScope.launch {
            class Face(val within: Float, val foot: Float, val since: Long)
            val known = HashMap<String, Face>()
            var last = ""
            while (true) {
                val at = kotlinx.coroutines.android.awaitFrame()
                val now = rows()
                val line = now.entries.sortedBy { it.value.first }.joinToString(" ") { "${it.key}:${dp(it.value.first)}+${dp(it.value.second)}" }
                if (line != last && trace) android.util.Log.i("ChatTour", "TRACE ${at / 1_000_000 % 100000} $line")
                last = line
                val agents = now.filterKeys { it.startsWith("agent-") }
                for ((_, face) in now.filterKeys { it.startsWith("@face") }) {
                    val (key, row) = agents.entries.firstOrNull { face.first >= it.value.first - 1 && face.first <= it.value.first + it.value.second } ?: continue
                    val foot = row.first + row.second
                    val first = known.getOrPut(key) { Face(face.first - row.first, foot, at) }
                    travel = maxOf(travel, kotlin.math.abs(face.first - row.first - first.within))
                    if (at - first.since < 500_000_000L) travel = maxOf(travel, kotlin.math.abs(foot - first.foot))
                    seen++
                }
            }
        }
        /** What the lane holds now: the options or the looks, the field, and the room between them where both show. */
        fun lane(index: Int) {
            val now = rows()
            val options = now["@options"]
            val field = now["@field"]
            val gap = if (options != null && field != null) dp(field.first - options.first - options.second) else "-"
            android.util.Log.i("ChatTour", "TOUR LANE $index options=${if (options != null) 1 else 0} field=${if (field != null) 1 else 0} gap=$gap")
        }
        /** How far what was on screen at the last answer went since, for the agent's words and its next input: up (negative) only. */
        fun said(index: Int) {
            if (before.isEmpty()) return
            val now = transcript()
            val moves = before.mapNotNull { (key, was) -> now[key]?.let { it.first - was.first } }.sorted()
            android.util.Log.i("ChatTour", "TOUR SAID $index moved=${dp(moves.getOrNull(moves.size / 2) ?: 0f)} face=${dp(travel)}")
            travel = 0f
        }
        fun hold(what: String) {
            val after = transcript()
            val moves = before.mapNotNull { (key, was) -> after[key]?.let { it.first - was.first to it.second - was.second } }
            val moved = moves.map { it.first }.sorted().getOrNull(moves.size / 2) ?: 0f
            val shift = moves.maxOfOrNull { kotlin.math.abs(it.first - moved) } ?: 0f
            val grew = moves.maxOfOrNull { kotlin.math.abs(it.second) } ?: 0f
            val state = model.state.value
            val dots = if (state.status == ChatStatus.Working && state.pending == null) 1 else 0
            var line = "TOUR HOLD $what moved=${dp(moved)} shift=${dp(shift)} grew=${dp(grew)} peak=${if (what == "typed") "-" else dp(peak)} dots=$dots rows=${moves.size}"
            if (what == "typed") {
                val row = after.filterKeys { it.startsWith("user-") && it !in before }.values.firstOrNull()?.second ?: 0f
                line += " row=${dp(row)} beyond=${dp(kotlin.math.abs(moved) - row)}"
            }
            android.util.Log.i("ChatTour", "$line face=${dp(travel)}")
            travel = 0f
        }
        suspend fun shoot(what: String, settle: Long = 1100, held: String? = null) {
            delay(settle)
            held?.let(::hold)
            android.util.Log.i("ChatTour", "TOUR SHOT %02d-%s".format(++shot, what))
            delay(1500)
        }
        suspend fun settled() = model.state.first { it.status != ChatStatus.Working && it.pending == null && it.items.isNotEmpty() }
        var turn = 0
        while (true) {
            watching?.cancel()
            val state = settled()
            delay(250)
            if (model.state.value != state) continue
            if (state.status == ChatStatus.Completable) {
                delay(900)
                said(turn)
                android.util.Log.i("ChatTour", "TOUR FACE samples=$seen")
                shoot("completable", 200)
                model.complete(done)
                shoot("completing", 300)
                faces.cancel()
                android.util.Log.i("ChatTour", "TOUR END")
                return
            }
            val line = script.next ?: return
            val asked = state.input
            // Its motion over: the message landed, its input in.
            delay(900)
            said(turn)
            lane(turn)
            turn++
            when {
                line.kind == "step" -> {
                    val card = setupCards(state.items).values.last { it.step == line.step && it.open }
                    shoot("${card.step}-pending", 200)
                    watch()
                    host.perform(SetupStepAction.Primary, card)
                    shoot("${card.step}-working", 500, held = "working")
                    if (card.kind == SetupStepCard.Kind.Computer) {
                        host.live.first { it[card.key]?.phase == SetupStepCard.Phase.Waiting }
                        shoot("${card.step}-waiting", 500, held = "waiting")
                    }
                    model.state.first { s -> s.items.any { it.step?.id == card.step } }
                    shoot("${card.step}-done", 900, held = "done")
                }
                asked is ChatInput.Theme -> {
                    shoot("theme", 200)
                    watch()
                    val pick = asked.looks.first { it.id == "dark" }
                    host.show(pick)
                    shoot("theme-tried", 900, held = "theme-dark")
                    host.keep(pick)
                    model.pick(pick.id, "Picked the ${pick.label} theme")
                    shoot("theme-picked", 1000, held = "tap")
                }
                asked is ChatInput.Options && line.kind == "tap" -> {
                    shoot("asked", 200)
                    watch()
                    val option = asked.options.firstOrNull { it.label == line.text } ?: asked.options.first()
                    model.pick(option.id, option.label)
                    shoot("answered", 1000, held = "tap")
                }
                else -> {
                    shoot("asked", 200)
                    // Into the field first, as a person's words get there: typed, or a link pasted whole.
                    watch()
                    val pasted = line.text.startsWith("http")
                    var written = true
                    if (pasted) {
                        written = write(line.text)
                    } else {
                        for (end in 1..line.text.length) {
                            if (!write(line.text.take(end))) {
                                written = false
                                break
                            }
                            delay(if (line.text[end - 1] == ' ') 70 else 34)
                        }
                    }
                    shoot("typing", 600, held = "typing")
                    lane(turn - 1)
                    watch()
                    // The field's own button; a field that isn't there (never, in the recording) is answered all the same.
                    if (!written || !tapSend()) model.send(line.text)
                    shoot("typed", 1000, held = "typed")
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
            "computer" to ("For coding, Happy works best paired with your computer, so agents can use your real projects and tools." to "Paired Sam's MacBook Pro"),
            "inference" to ("Next, agents need an AI to run on: sign in with your ChatGPT account here and they'll use it." to "Imported Claude Max from Sam's MacBook Pro"),
            "github" to ("Connect GitHub and agents can open, review and update pull requests and issues for you." to "Connected GitHub as sam"),
            "gitlab" to ("Connect GitLab and agents can open and review merge requests for you." to "Connected GitLab as sam"),
            "plugins" to ("Agents can also use the services you work with. Connect the ones you want." to "Connected Vercel and Stripe"),
            "teammates" to ("If others will work with you, send them an invite." to "Invited 2 people"),
            "other" to ("One more step is set up outside the chat." to ""),
            "claude" to ("You mentioned you use Claude: I found your Claude Max sign-in on Sam's MacBook Pro. Import it and your agents run on it." to "Imported Claude Max from Sam's MacBook Pro"),
            "profile" to ("What should your teammates call you?" to "Saved your name"),
            "mobileApp" to ("You're on your phone already, so that step is done." to ""),
            "card" to ("Keep a card on file so adding credit later takes one tap. Adding one now earns you \$10 of free credit." to "Added Visa •••• 4242"),
            "credit" to ("Your agents run on Happy Inference, which needs some credit to start." to "Added \$20 of credit"),
        )

        private fun gate(card: String) = when (card) {
            "github", "gitlab" -> "plugins" to card
            "other" -> "someday" to null
            "card" -> "paymentMethod" to null
            "claude" -> "inference" to "claude"
            "credit" -> "payment" to null
            else -> card to null
        }

        private fun live(card: String, phase: String, required: Boolean): Map<String, SetupStepLive> {
            val (step, focus) = gate(card)
            val now = when (phase) {
                "mobile" -> SetupStepCard.Phase.Done()
                "working" -> SetupStepCard.Phase.Working
                "waiting" -> SetupStepCard.Phase.Waiting
                else -> SetupStepCard.Phase.Pending
            }
            return mapOf((focus?.let { "$step:$it" } ?: step) to SetupStepLive(now, required, found = found(phase)))
        }

        /** The AI step's sign-ins found on Sam's MacBook Pro, for `--es phase found…`. */
        private fun found(phase: String): List<FoundSignIn> {
            val mac = "Sam's MacBook Pro"
            fun claude(state: FoundSignIn.State) = FoundSignIn("c1/claude", mac, state, "claude-code", "Claude", "max")
            val chatgpt = FoundSignIn("c1/codex", mac, FoundSignIn.State.Ready, "codex", "ChatGPT", "plus")
            val key = FoundSignIn("c1/key", mac, FoundSignIn.State.Ready, "openai", "OpenAI", key = true)
            return when (phase) {
                "looking" -> listOf(FoundSignIn("c1", mac, FoundSignIn.State.Looking))
                "none" -> listOf(FoundSignIn("c1", mac, FoundSignIn.State.NoneFound))
                "found" -> listOf(claude(FoundSignIn.State.Ready), chatgpt, key)
                "importing" -> listOf(claude(FoundSignIn.State.Importing), chatgpt, key)
                "imported" -> listOf(claude(FoundSignIn.State.Imported), chatgpt, key)
                "failed" -> listOf(claude(FoundSignIn.State.Failed("Claude refused this sign-in. Sign in again on that computer.")), chatgpt, key)
                else -> emptyList()
            }
        }

        private fun scene(card: String, phase: String, avatar: ChatAvatar?): OnboardingChat {
            val (step, focus) = gate(card)
            val (said, came) = SAID.getValue(card)
            val items = buildList {
                add(ChatItem("a0", ChatRole.Agent, said, null, "", offersStep = step, offersFocus = focus))
                if (phase == "done" || phase == "skipped") {
                    add(ChatItem("u0", ChatRole.User, if (phase == "done") came else "Skipped", null, "", "a0", step = ChatStepResult(step, skipped = phase == "skipped")))
                }
                // Asked about in between: the step is offered again, and that card is the live one.
                if (phase == "continued") {
                    add(ChatItem("u0", ChatRole.User, "Can I do this later?", null, "", "a0"))
                    add(ChatItem("a1", ChatRole.Agent, "Yes, it stays in Settings. It is still here when you want it.", null, "", offersStep = step, offersFocus = focus))
                }
            }
            val over = phase == "done" || phase == "skipped"
            return OnboardingChat(
                if (over) ChatStatus.Working else ChatStatus.Waiting, items, if (over) ChatInput.None else ChatInput.Step(step, focus), FakeOnboardingChat.SERVER,
                "1", items.last { it.role == ChatRole.Agent }.id.takeUnless { over }, steady = true, avatar = avatar,
            )
        }

        fun theme(avatar: ChatAvatar?) = CardScene(
            OnboardingChat(
                ChatStatus.Waiting, listOf(ChatItem("a0", ChatRole.Agent, "GitHub is connected. Pick a look for Happy.", null, "")), ChatInput.Theme(ChatLook.STANDARD),
                FakeOnboardingChat.SERVER, "1", "a0", steady = true, avatar = avatar,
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
