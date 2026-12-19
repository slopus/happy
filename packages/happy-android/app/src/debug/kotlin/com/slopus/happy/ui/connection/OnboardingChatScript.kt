package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.ChatStepResult
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.OnboardingChatJson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * Debug builds only: a recorded onboarding chat (`assets/onboarding/chat-phone.json`,
 * the interview's own recording: agent and user lines in order, each agent
 * line with the options, step or input it asked for) played as the server
 * would say it: words taken only where its input offers them (a text input, or options that carry a text box), a face, setup steps answered by the server's own
 * item once [finishStep] is told, the theme input and Complete. The agent's
 * tool calls in the recording are not the chat's and are left out. The
 * person's lines are whatever is sent; the recording's own are [next], for a
 * fixture that plays them itself.
 */
internal class ScriptedOnboardingChat(
    recording: String,
    /** How long the agent takes over each turn. */
    private val pace: Long = 1500,
    private val avatar: ChatAvatar? = ChatAvatar.Founder,
    /** Opens with this many of the recording's lines already said. */
    upTo: Int = 0,
    /** Every options input takes words too, as a server may open any of them. */
    private val wordsToo: Boolean = false,
) : OnboardingChatApi {
    class Line(val agent: Boolean, val text: String, val kind: String, val options: List<String>, val step: String?, val focus: String?, val skipped: Boolean, val raw: String)

    val lines: List<Line> = (Json.parseToJsonElement(recording) as JsonObject).let { root ->
        (root["items"] as JsonArray).map { it as JsonObject }.map { item ->
            fun text(key: String) = (item[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            Line(
                agent = text("role") == "agent",
                text = text("text").orEmpty(),
                kind = text("kind").orEmpty(),
                options = (item["options"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
                step = text("step"),
                focus = text("focus"),
                skipped = text("outcome") == "skipped",
                raw = text("raw").orEmpty(),
            )
        }.filter { it.kind != "tool" && it.kind != "tool_result" }
    }

    /** What has been said: [items] with the recording line each came from, [at] the next line of the recording, and whether the agent is at work. */
    private data class Said(val items: List<ChatItem>, val at: Int, val working: Boolean, val completed: Boolean = false)

    private val said = MutableStateFlow(Said(emptyList(), 0, working = true))
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var ids = 0

    init {
        if (upTo > 0) {
            var now = Said(emptyList(), 0, working = false)
            while (now.at < upTo.coerceAtMost(lines.size)) now = now.copy(items = now.items + item(lines[now.at], now.items), at = now.at + 1)
            said.value = now.copy(working = now.at < lines.size && lines[now.at].agent)
            if (said.value.working) speak(pace)
        } else {
            speak(pace)
        }
    }

    /** The recording's next line of the person's, if the chat waits for one. */
    val next: Line? get() = said.value.takeUnless { it.working }?.let { lines.getOrNull(it.at) }?.takeUnless { it.agent }

    /** The newest agent line said. */
    private fun asked(now: Said): Line? = lines.take(now.at).lastOrNull { it.agent }

    private fun item(line: Line, before: List<ChatItem>): ChatItem {
        val agent = before.lastOrNull { it.role == ChatRole.Agent }?.id
        return ChatItem(
            id = "i${ids++}",
            role = if (line.agent) ChatRole.Agent else ChatRole.User,
            text = line.text,
            optionId = null,
            createdAt = "2026-12-18T09:00:00Z",
            replyTo = agent.takeUnless { line.agent },
            step = line.step?.takeIf { !line.agent && line.kind == "step" }?.let { ChatStepResult(it, line.skipped) },
            offersStep = line.step.takeIf { line.agent },
            offersFocus = line.focus.takeIf { line.agent },
        )
    }

    /** The agent's next lines, a turn's time from now. */
    private fun speak(after: Long): Job = scope.launch {
        delay(after)
        said.update { now ->
            var next = now
            while (next.at < lines.size && lines[next.at].agent) next = next.copy(items = next.items + item(lines[next.at], next.items), at = next.at + 1)
            next.copy(working = false)
        }
    }

    /** What a recorded agent line asked for: the `input` of its `onboarding_reply` call, as the agent wrote it. */
    private fun asked(line: Line): JsonObject? = runCatching {
        (Json.parseToJsonElement(line.raw) as? JsonArray)?.firstNotNullOfOrNull { (it as? JsonObject)?.get("input") as? JsonObject }
    }.getOrNull()

    /** The line's input, read as the server's own would be ([OnboardingChatJson.input]): its options by their ids, and their placeholder where they take words too. */
    private fun input(line: Line?): ChatInput = when {
        line == null || line.kind == "complete" -> ChatInput.None
        else -> asked(line)?.let(OnboardingChatJson::input) ?: when {
            // A line with no call of its own (one made up here): what its fields say.
            line.options.isNotEmpty() -> ChatInput.Options(line.options.mapIndexed { index, label -> ChatOption("o$index", label) })
            line.step != null -> ChatInput.Step(line.step, line.focus)
            else -> ChatInput.Text(null)
        }
    }

    /** Whether the line's input takes words: a text input, or options with a `text` of their own. */
    private fun takesWords(line: Line?): Boolean = line != null && line.kind != "complete" && OnboardingChatJson.takesWords(asked(line))

    private fun chat(now: Said, seen: Int): OnboardingChat {
        val line = asked(now)
        val status = when {
            now.completed -> ChatStatus.Completed
            now.working -> ChatStatus.Working
            line?.kind == "complete" -> ChatStatus.Completable
            else -> ChatStatus.Waiting
        }
        val waiting = status == ChatStatus.Waiting
        var input = if (waiting) input(line) else ChatInput.None
        // Words are taken only where the agent's input offers them: a text input, options that carry a text box of
        // their own (`"text":{…}`), or one the recording's person typed an answer to (a question under a step's card).
        val typedNext = lines.getOrNull(now.at)?.let { !it.agent && it.kind == "typed" } == true
        var open = waiting && (input is ChatInput.Text || takesWords(line) || typedNext)
        if (wordsToo && input is ChatInput.Options) {
            input = input.copy(placeholder = input.placeholder ?: "Or say it in your own words")
            open = true
        }
        return OnboardingChat(
            status = status,
            items = now.items.drop(seen),
            input = input,
            server = SERVER,
            cursor = "${now.items.size}/${status.name}",
            awaiting = now.items.lastOrNull { it.role == ChatRole.Agent }?.id.takeIf { waiting },
            textOpen = open,
            steady = true,
            avatar = avatar,
        )
    }

    override suspend fun create(): CloudServer = SERVER

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        delay(120)
        val seen = after?.substringBefore('/')?.toIntOrNull() ?: 0
        val status = after?.substringAfter('/', "")
        val now = withTimeoutOrNull(wait * 1000L) { said.first { after == null || it.items.size > seen || chat(it, 0).status.name != status } } ?: said.value
        return chat(now, seen)
    }

    override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
        delay(350)
        val now = said.value
        if (now.items.none { it.id == replyTo }) throw CloudException(CloudException.Reason.Failed)
        val line = asked(now)
        val text = when (message) {
            is ChatMessage.Text -> message.text
            is ChatMessage.Option -> (input(line) as? ChatInput.Options)?.options?.firstOrNull { it.id == message.id }?.label
                ?: ChatLook.STANDARD.firstOrNull { it.id == message.id }?.let { "Picked the ${it.label} theme" }
                ?: message.id
        }
        val user = ChatItem("i${ids++}", ChatRole.User, text, (message as? ChatMessage.Option)?.id, "2026-12-18T09:00:00Z", replyTo)
        // The recording's own line goes with it, where the person's was due; a question out of turn is answered in place.
        val due = lines.getOrNull(now.at)?.takeIf { !it.agent && it.kind != "step" }
        if (due != null) {
            said.value = now.copy(items = now.items + user, at = now.at + 1, working = true)
            speak(pace)
        } else {
            said.value = now.copy(items = now.items + user, working = true)
            scope.launch {
                delay(pace)
                said.update { then ->
                    val again = Line(agent = true, "The card is still here when you're ready.", "reply", emptyList(), line?.step, line?.focus, skipped = false, raw = "")
                    then.copy(items = then.items + item(again, then.items), working = false)
                }
            }
        }
        return ChatAnswer(chat(said.value, 0), ChatOutcome.Accepted(user))
    }

    /** The setup step [step] is done or [skipped]: the server's own item for it, then the agent goes on from the recording's. */
    fun finishStep(step: String, skipped: Boolean = false) {
        said.update { now ->
            val index = (now.at until lines.size).firstOrNull { !lines[it].agent && lines[it].kind == "step" && lines[it].step == step } ?: return@update now
            val line = lines[index].let { if (skipped) Line(false, "Skipped", "step", emptyList(), step, null, skipped = true, raw = "") else it }
            now.copy(items = now.items + item(line, now.items), at = index + 1, working = true)
        }
        speak(pace)
    }

    override suspend fun complete(server: String): CloudServer {
        delay(2600)
        said.update { it.copy(completed = true) }
        return SERVER.copy(name = "sam", url = "https://sam.happy-clusters.com/", displayName = "Sam", onboardingChatOpen = false)
    }

    companion object {
        val SERVER = FakeOnboardingChat.SERVER
    }
}

/**
 * Debug builds only: the steps as a fixture plays them. A step's action
 * works for [working] ms, the computer's then waits on the computer for
 * [waits] ms, and [done] is told; Skip tells it at once. Looks are shown
 * through [look], which the fixture's theme follows.
 */
internal class ScriptStepHost(
    private val scope: CoroutineScope,
    look: String = "system",
    private val working: Long = 1800,
    private val waits: Long = 2600,
    /** Steps that stay as [live] has them: nothing finishes. */
    private val holds: Boolean = false,
    /** Its sign-in fails once ([trouble]) and goes through on Try again ([retry]). */
    failJoin: Boolean = false,
    private val done: (step: String, skipped: Boolean) -> Unit = { _, _ -> },
) : SetupStepHost {
    override val live = MutableStateFlow(emptyMap<String, SetupStepLive>())
    override val acts = MutableStateFlow(!failJoin)
    override val trouble = MutableStateFlow(false)

    init {
        if (failJoin) scope.launch {
            delay(1500)
            trouble.value = true
        }
    }

    override fun retry() {
        if (!trouble.value) return
        trouble.value = false
        scope.launch {
            delay(1200)
            acts.value = true
        }
    }
    override val look = MutableStateFlow(look)
    private val runs = HashMap<String, Job>()

    override fun perform(action: SetupStepAction, card: SetupStepCard) {
        // Not in yet: as the app's host, the tap asks for the sign-in again.
        if (!acts.value) return retry()
        when (action) {
            SetupStepAction.Skip -> if (!holds) done(card.step, true)
            SetupStepAction.Cancel -> {
                runs.remove(card.key)?.cancel()
                live.update { it - card.key }
            }
            SetupStepAction.Primary, SetupStepAction.More -> runs[card.key] = scope.launch {
                live.update { it + (card.key to SetupStepLive(SetupStepCard.Phase.Working)) }
                if (holds) return@launch
                delay(working)
                if (card.kind == SetupStepCard.Kind.Computer) {
                    live.update { it + (card.key to SetupStepLive(SetupStepCard.Phase.Waiting, subject = COMPUTER)) }
                    delay(waits / 2)
                    live.update { it + (card.key to SetupStepLive(SetupStepCard.Phase.Waiting, subject = COMPUTER, linking = true)) }
                    delay(waits / 2)
                }
                done(card.step, false)
            }
        }
    }

    /** A found sign-in imported: it spins, then is Imported, in place. */
    override fun import(found: FoundSignIn) {
        fun turn(state: FoundSignIn.State) = live.update { live ->
            val step = live["inference"] ?: return@update live
            live + ("inference" to step.copy(found = step.found.map { if (it.id == found.id) it.copy(state = state) else it }))
        }
        scope.launch {
            turn(FoundSignIn.State.Importing)
            delay(working)
            turn(FoundSignIn.State.Imported)
        }
    }

    override fun show(look: ChatLook) {
        this.look.value = look.id
    }

    override fun keep(look: ChatLook) = show(look)
}

/** The computer the recording pairs. */
private const val COMPUTER = "Sam's MacBook Pro"
