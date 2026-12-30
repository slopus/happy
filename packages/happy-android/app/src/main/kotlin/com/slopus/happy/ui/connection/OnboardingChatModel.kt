package com.slopus.happy.ui.connection

import android.content.SharedPreferences
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.slopus.happy.analytics.ChatFailedAction
import com.slopus.happy.analytics.OnboardingChatMetrics
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudOnboardingChat
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.OnboardingChatException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlin.random.Random

/** The one answer on its way: to the agent item [replyTo] (its idempotency key too), shown as [label] while it goes. */
data class PendingChatMessage(val replyTo: String, val message: ChatMessage, val label: String)

/** What went wrong for good, said inline under the transcript. */
enum class ChatProblem {
    /** The transcript couldn't be read and trying again won't help (the session, the server gone): Try again reads it again. */
    Read,

    /** Complete was refused, or didn't go through in its time: Try again completes again, the same if it had. */
    Complete,

    /** A step result was refused. Try again only while the same card is live. */
    Step,

    /** `429`: past the chat's limits. */
    Limited,

    /** `422`: not an answer the message takes. */
    Invalid,

    /** `404`: the message answered is no longer the chat's. */
    Gone,

    /** `413`: the words are too long. */
    TooLong,
}

/** The chat as the screen draws it. */
data class OnboardingChatState(
    val items: List<ChatItem> = emptyList(),
    /** Until the first read, working: the agent speaks first. */
    val status: ChatStatus = ChatStatus.Working,
    val input: ChatInput = ChatInput.None,
    /** The agent item the input answers. */
    val awaiting: String? = null,
    val pending: PendingChatMessage? = null,
    val problem: ChatProblem? = null,
    val completing: Boolean = false,
    val completedServer: CloudServer? = null,
    /** Several tries in a row didn't reach the server: a quiet "Reconnecting…". */
    val reconnecting: Boolean = false,
    /** The agent's input takes words now (`text_open`): a text input, or options or a step's card that offer them too. */
    val textOpen: Boolean = false,
    /**
     * A server with the setup steps (it says `text_open`, or whose face the agent has): under the transcript is one
     * steady lane, where the options, the looks and the field come and go without moving what is above. False from a
     * server before them: the footer as it was.
     */
    val steady: Boolean = false,
    /** Whose face the agent's turns have; null from a server before the faces: no face, the transcript as it was. */
    val avatar: ChatAvatar? = null,
    /** The agent works on a step that changed while the chat waits (the server's `typing`): the dots, its card still live. */
    val wokenByStep: Boolean = false,
    /**
     * The agent has waited a while on something the person can't answer here (no input, or a step this phone doesn't
     * do): the field is offered, so the chat is never stuck. Cleared by anything new.
     */
    val stalled: Boolean = false,
    /** The fixed subject the server put on what it asks now ([OnboardingChat.topic]): for analytics alone. */
    val topic: String? = null,
    val continueOnDesktop: Boolean = false,
)

/** What goes under the transcript now: nothing while an answer is on its way, the chat is completing, or something failed for good that isn't the answer's. */
val OnboardingChatState.shownInput: ChatInput
    get() = when {
        pending != null || completing || status != ChatStatus.Waiting || awaiting == null -> ChatInput.None
        problem == ChatProblem.Read || problem == ChatProblem.Limited -> ChatInput.None
        input.emptyChoice -> ChatInput.None
        else -> input
    }

/** Whether nothing more can be said here: the chat is finishing, or failed in a way words can't help. */
private val OnboardingChatState.closed: Boolean
    get() = pending != null || completing || status != ChatStatus.Waiting || problem == ChatProblem.Read || problem == ChatProblem.Limited

/**
 * The agent item words answer now, or null where none are taken: the field is the agent's to offer, with a text input,
 * or with options or a step's card where the server says words are taken too (`text_open`), and at once for a step this
 * phone has no card for. Gone while an answer is on its way and while the agent writes, until it offers words again.
 */
val OnboardingChatState.textReplyTo: String?
    get() = when (val input = shownInput) {
        ChatInput.None -> awaiting.takeIf { textOpen || stalled }
        is ChatInput.Step -> awaiting.takeIf { textOpen || !input.doneHere }
        is ChatInput.Text -> awaiting
        else -> awaiting.takeIf { textOpen }
    }.takeUnless { closed }

/**
 * The setup steps whose cards this phone can do: the profile, notifications and payment steps through their own pages
 * ([com.slopus.happy.ui.gates.ChatGateRoute]); the mobile app's is done by this phone being here.
 */
private val PHONE_STEPS = setOf("computer", "inference", "plugins", "teammates", "profile", "mobileApp", "notifications", "paymentMethod", "payment")

/** Whether this phone's card can do the step: the others are done elsewhere, and waiting on one would never end here. */
val ChatInput.Step.doneHere: Boolean get() = step in PHONE_STEPS

private val ChatInput.emptyChoice: Boolean
    get() = this is ChatInput.Options && options.isEmpty() || this is ChatInput.Theme && looks.isEmpty()

/** Whether nothing the agent offers can be answered on this phone, so a wait on it would never end ([OnboardingChatState.stalled]). */
internal val OnboardingChatState.offersNothing: Boolean
    get() = status == ChatStatus.Waiting && pending == null && !completing && problem == null && awaiting != null && !textOpen &&
        (input == ChatInput.None || input.emptyChoice)

/** The field shows: only while the agent's input offers words. */
val OnboardingChatState.textShown: Boolean get() = textReplyTo != null

/** What is offered over the field, or alone: options or looks to pick, else nothing. */
val OnboardingChatState.shownChoice: ChatInput
    get() = shownInput.takeIf { it is ChatInput.Options || it is ChatInput.Theme } ?: ChatInput.None

/** The field's placeholder the agent asked for, if it asks for words now. */
val OnboardingChatState.placeholder: String?
    get() = when (val input = shownInput) {
        is ChatInput.Text -> input.placeholder
        is ChatInput.Options -> input.placeholder
        else -> null
    }

/** The setup step the agent waits on now, if its input is a step's card. */
/** The agent is at work: the typing dots. While working, and while waiting on a step that changed (the server's `typing`). */
val OnboardingChatState.typing: Boolean
    get() = status == ChatStatus.Working || (status == ChatStatus.Waiting && wokenByStep)

val OnboardingChatState.awaitedStep: ChatInput.Step? get() = (input as? ChatInput.Step)?.takeIf { status == ChatStatus.Waiting }

/** Where the answer on its way is kept, so it outlives the process and goes on when the chat opens again. */
interface PendingAnswers {
    fun load(server: String): PendingChatMessage?

    fun save(server: String, pending: PendingChatMessage)

    fun clear(server: String)
}

/** [PendingAnswers] in prefs, one JSON object per server. */
class PrefsPendingAnswers(
    private val prefs: SharedPreferences,
    private val membership: com.slopus.happy.connection.CloudMembership? = null,
) : PendingAnswers {
    private fun key(server: String) = membership?.let { Json.encodeToString(it) } ?: server

    override fun load(server: String): PendingChatMessage? {
        val kept = prefs.getString(key(server), null) ?: return null
        val json = runCatching { Json.parseToJsonElement(kept) as? JsonObject }.getOrNull() ?: return null
        fun text(key: String) = (json[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
        val replyTo = text("reply_to") ?: return null
        val ids = (json["option_ids"] as? kotlinx.serialization.json.JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { id -> id.isString }?.contentOrNull }
        val message = text("step")?.let { ChatMessage.Step(it) }
            ?: ids?.takeIf { it.isNotEmpty() }?.let { ChatMessage.Options(it) }
            ?: text("option_id")?.let { ChatMessage.Option(it) } ?: text("text")?.let { ChatMessage.Text(it) } ?: return null
        return PendingChatMessage(replyTo, message, text("label") ?: (message as? ChatMessage.Text)?.text.orEmpty())
    }

    override fun save(server: String, pending: PendingChatMessage) {
        val fields = mutableMapOf<String, kotlinx.serialization.json.JsonElement>("reply_to" to JsonPrimitive(pending.replyTo), "label" to JsonPrimitive(pending.label))
        when (val message = pending.message) {
            is ChatMessage.Step -> fields["step"] = JsonPrimitive(message.id)
            is ChatMessage.Text -> fields["text"] = JsonPrimitive(message.text)
            is ChatMessage.Option -> fields["option_id"] = JsonPrimitive(message.id)
            is ChatMessage.Options -> fields["option_ids"] = kotlinx.serialization.json.JsonArray(message.ids.map(::JsonPrimitive))
        }
        prefs.edit().putString(key(server), JsonObject(fields).toString()).apply()
    }

    override fun clear(server: String) {
        prefs.edit().remove(key(server)).apply()
    }

    companion object {
        const val PREFS = "happy-onboarding-chat"
    }
}

/**
 * One server's onboarding chat: reads it, long-polling while [show]n and
 * never otherwise, and sends what the person writes or picks. An answer and
 * Complete are tried again with the same body while shown (1 s, doubling to
 * 30 s, with jitter), until the server answers for good: an answer without
 * end, Complete for [COMPLETE_MS] before it has failed ([ChatProblem.Complete]).
 * Outlives a rotation (it is the chat page's ViewModel); the answer on its
 * way outlives the process too ([answers]).
 */
class OnboardingChatModel(
    private val api: OnboardingChatApi,
    private val server: String,
    private val answers: PendingAnswers,
    private val random: Random = Random.Default,
    /** What analytics keeps of this chat; null where none is told. */
    val metrics: OnboardingChatMetrics? = null,
) : ViewModel() {
    private val mutableState = MutableStateFlow(OnboardingChatState(pending = answers.load(server)))
    val state: StateFlow<OnboardingChatState> = mutableState.asStateFlow()

    private var cursor: String? = null
    private var read = false
    private var shown = false
    private var polling: Job? = null
    private var delivering: Job? = null
    private var completing: Job? = null
    private var done: ((CloudServer) -> Unit)? = null
    /** Complete went through and [done] was told: its server is opening. */
    private var over = false
    private var watching: Job? = null

    init {
        // Never stuck: a wait on nothing this phone can answer offers the field after a while, and the agent at work for
        // long with nothing new has the chat read again from the cursor.
        watching = viewModelScope.launch {
            var last: List<Any?>? = null
            state.collect { s ->
                val now = listOf(s.items.size, s.status, s.awaiting, s.input, s.textOpen, s.pending, s.problem)
                if (now == last) return@collect
                last = now
                if (s.stalled) mutableState.update { it.copy(stalled = false) }
                stallTimer?.cancel()
                stallTimer = launch {
                    when {
                        s.offersNothing -> {
                            delay(STALL_MS)
                            if (state.value.offersNothing) mutableState.update { it.copy(stalled = true) }
                        }
                        s.status == ChatStatus.Working && s.pending == null -> {
                            delay(WORKING_PATIENCE_MS)
                            if (shown && state.value.status == ChatStatus.Working && state.value.items.size == s.items.size) poll()
                        }
                    }
                }
            }
        }
    }

    private var stallTimer: Job? = null

    /** On screen: reading starts, and an answer or Complete under way goes on. */
    fun show() {
        shown = true
        metrics?.opened()
        poll()
        // A restored reply must wait for the first ownership read.
        if (read) deliver()
        if (state.value.completing && !over) completing = finish()
    }

    /** Off screen: nothing is read or sent until it shows again. */
    fun hide() {
        shown = false
        listOf(polling, delivering, completing).forEach { it?.cancel() }
        polling = null
        delivering = null
        completing = null
        mutableState.update { it.copy(reconnecting = false) }
    }

    /**
     * Tries [call] until it answers or fails for good: a [transient] failure
     * waits and tries again, saying so after a few; anything else is thrown.
     */
    private suspend fun <T> persistently(what: ChatFailedAction, call: suspend () -> T): T {
        var tries = 0
        while (true) {
            try {
                return call().also { mutableState.update { s -> s.copy(reconnecting = false) } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                metrics?.failing(what, e)
                if (!transient(e)) throw e
                tries++
                if (tries >= RECONNECTING_AFTER) mutableState.update { it.copy(reconnecting = true) }
                val ceiling = (FIRST_RETRY_MS shl (tries - 1).coerceAtMost(5)).coerceAtMost(MAX_RETRY_MS)
                // Full jitter over the upper half, so many phones don't come back at once.
                delay(ceiling / 2 + random.nextLong(ceiling / 2 + 1))
            }
        }
    }

    /**
     * Only what the network did: offline, a timeout, a 5xx. Anything else, a body this client can't read
     * included, is final and shows, as trying it again would fail the same way for ever.
     */
    private fun transient(e: Exception) = e is CloudException && e.reason == CloudException.Reason.Unreachable

    /**
     * A setup step's gate turned, as the app heard from the chat's server ([eachGateChange]). The server works the
     * steps out only as a read starts and on a send, so the read now waiting is dropped and one starts at once, from
     * the same cursor: its own item for the step comes with it. Nothing where no read is under way (off screen, the
     * chat over, or failed for good): the next read there is a new one anyway.
     */
    fun gateChanged() {
        if (polling?.isActive == true) poll()
    }

    /** A read from the cursor, then long polls, until the chat has nothing more to say. */
    private fun poll() {
        polling?.cancel()
        if (!shown || state.value.problem == ChatProblem.Read) return
        polling = viewModelScope.launch {
            while (isActive && state.value.status != ChatStatus.Completed && !state.value.completing) {
                val before = state.value
                val answer = try {
                    // The first read answers at once, so the transcript shows; then each waits for what comes next.
                    persistently(ChatFailedAction.Read) { api.read(server, cursor, if (read) CloudOnboardingChat.MAX_WAIT else 0) }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    mutableState.update { it.copy(problem = ChatProblem.Read) }
                    return@launch
                }
                if (!isActive) return@launch
                if (!answer.continueOnDesktop && answer.status == ChatStatus.Waiting && answer.awaiting.isNullOrBlank()) {
                    // There is no safe reply target. Offer a fresh read instead of inventing an id.
                    cursor = null
                    read = false
                    metrics?.failing(ChatFailedAction.Read, kotlinx.serialization.SerializationException("no awaiting"))
                    mutableState.update { it.copy(problem = ChatProblem.Read) }
                    return@launch
                }
                val first = !read
                read = true
                apply(answer)
                if (first) deliver()
                // A server that answers at once with nothing new isn't asked again straight away.
                if (state.value.items.size == before.items.size && state.value.status == before.status) delay(EMPTY_READ_PAUSE_MS)
            }
        }
    }

    private fun apply(answer: OnboardingChat, accepted: ChatItem? = null) {
        cursor = answer.cursor ?: cursor
        val sending = state.value.pending != null
        mutableState.update { state ->
            // Keep polling for desktop completion, without giving cards or saved replies a target.
            if (answer.continueOnDesktop) return@update OnboardingChatState(status = answer.status, continueOnDesktop = true)
            val known = state.items.mapTo(HashSet()) { it.id }
            val items = state.items + (answer.items + listOfNotNull(accepted)).distinctBy { it.id }.filter { it.id !in known }
            // The answer on its way is in the transcript already, or the chat has moved past what it answers (a read saw
            // it taken before its response came, or a response lost after the server took it): it is done, and its bubble
            // goes in the same update its item comes in, so the two never show together.
            val pending = state.pending?.takeUnless { p -> settled(p, answer, items, known, state.steady || answer.steady) }
            state.copy(
                continueOnDesktop = false, items = items, status = answer.status, input = answer.input, awaiting = answer.awaiting, pending = pending,
                textOpen = answer.textOpen, steady = state.steady || answer.steady, avatar = answer.avatar ?: state.avatar,
                wokenByStep = answer.wokenByStep, topic = answer.topic,
                completedServer = answer.server.takeIf { answer.status == ChatStatus.Completed },
                problem = state.problem.takeIf { answer.status != ChatStatus.Completed && answer.awaiting == state.awaiting },
            )
        }
        if (state.value.pending == null) answers.clear(server)
        // Dropped here, the answer has nothing left to deliver: the delivery still trying stops. (Its own response clears
        // the answer before it gets here, so it never stops itself.)
        if (sending && state.value.pending == null) {
            metrics?.settled(state.value.items)
            delivering?.cancel()
            delivering = null
            mutableState.update { it.copy(reconnecting = false) }
        }
    }

    /**
     * Whether the answer [p] on its way is over as of [answer]: its item is in [items], or the chat moved past what it
     * answered. Where words go beside options or a card ([steady]), the item they answer has other items of the
     * person's too (the step's own, words sent to it before): only words of theirs to that item, the same or new with
     * this read ([known]: the ids before it), say this one landed.
     */
    private fun settled(p: PendingChatMessage, answer: OnboardingChat, items: List<ChatItem>, known: Set<String>, steady: Boolean): Boolean {
        if (answer.status == ChatStatus.Completed || answer.status == ChatStatus.Completable) return true
        if (p.message is ChatMessage.Step) {
            return answer.awaiting != p.replyTo || (answer.input as? ChatInput.Step)?.step != p.message.id ||
                items.any { it.replyTo == p.replyTo && it.step?.id == p.message.id }
        }
        val words = (p.message as? ChatMessage.Text)?.text
        if (steady && words != null) {
            return items.any { it.role == ChatRole.User && it.step == null && it.replyTo == p.replyTo && (it.text == words || it.id !in known) }
        }
        return answer.awaiting != p.replyTo || items.any { it.role == ChatRole.User && it.step == null && it.replyTo == p.replyTo }
    }

    /** A finished gate still needs its own hidden chat reply. Only answer the exact card still waiting. */
    fun installed(card: SetupStepCard) {
        val current = state.value
        if (current.awaiting != card.item || current.awaitedStep?.step != card.step || current.problem != null) return
        send(ChatMessage.Step(card.step), "", card.item)
    }

    /** Sends [text] typed in the field. */
    fun send(text: String) {
        val words = text.trim()
        if (words.isNotEmpty()) send(ChatMessage.Text(words), words, state.value.textReplyTo)
    }

    /** A tap may reach the model after another device has advanced the conversation. */
    fun skip(card: SetupStepCard) {
        val current = state.value
        if (!shown || !card.open || current.awaiting != card.item || (current.shownInput as? ChatInput.Step)?.step != card.step) return
        send(ChatMessage.Option(SKIP_STEP), "Skip", card.item)
    }

    /** Sends the option [id], labelled [label]. */
    fun pick(id: String, label: String) = send(ChatMessage.Option(id), label, state.value.awaiting)

    /**
     * Sends the options [ids] ticked together (a `multiple` input's Continue), in the options' order, labelled as the
     * server labels the item it makes of them: their labels joined with ", ". One alone is still `option_ids`.
     */
    fun pickAll(ids: Collection<String>) {
        val options = (state.value.shownInput as? ChatInput.Options)?.options ?: return
        val picked = options.filter { it.id in ids }.take(MAX_PICKS)
        if (picked.isEmpty()) return
        send(ChatMessage.Options(picked.map { it.id }), picked.joinToString(", ") { it.label }, state.value.awaiting)
    }

    private fun send(message: ChatMessage, label: String, replyTo: String?) {
        val current = state.value
        if (current.continueOnDesktop || replyTo == null || current.pending != null) return
        val pending = PendingChatMessage(replyTo, message, label)
        answers.save(server, pending)
        metrics?.answering(pending)
        mutableState.update { it.copy(pending = pending, problem = it.problem.takeIf { p -> p == ChatProblem.Read }) }
        deliver()
    }

    /** The answer on its way, tried until the server takes it, moves past it or refuses it for good. */
    private fun deliver() {
        if (!shown || delivering?.isActive == true) return
        val pending = state.value.pending ?: return
        delivering = viewModelScope.launch {
            val answer = try {
                persistently(ChatFailedAction.Answer) { api.send(server, pending.replyTo, pending.message) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // Final: the answer goes, and the page says why; the input comes back where it can help.
                answers.clear(server)
                metrics?.dropped()
                val problem = if (pending.message is ChatMessage.Step) ChatProblem.Step else when ((e as? OnboardingChatException)?.reason) {
                    OnboardingChatException.Reason.Limited -> ChatProblem.Limited
                    OnboardingChatException.Reason.InvalidAnswer -> ChatProblem.Invalid
                    OnboardingChatException.Reason.TooLarge -> ChatProblem.TooLong
                    else -> ChatProblem.Gone
                }
                mutableState.update { it.copy(pending = null, problem = problem) }
                return@launch
            }
            if (!isActive) return@launch
            when (val outcome = answer.outcome) {
                // Its bubble becomes the server's item, in the same place.
                is ChatOutcome.Accepted -> {
                    metrics?.accepted()
                    mutableState.update { it.copy(pending = null) }
                    apply(answer.chat, outcome.item)
                }
                // The agent moved on: the answer goes, and what is asked now shows.
                ChatOutcome.Superseded -> {
                    metrics?.dropped()
                    mutableState.update { it.copy(pending = null) }
                    apply(answer.chat)
                }
            }
            answers.clear(server)
            // What comes after the answer is read from here.
            poll()
        }
    }

    /** Complete: [done] with the server under its real name, tried until the server answers or its time is up. */
    fun complete(done: (CloudServer) -> Unit) {
        this.done = done
        if (state.value.continueOnDesktop || state.value.completing || state.value.status == ChatStatus.Completed) return
        polling?.cancel()
        mutableState.update { it.copy(completing = true, problem = null) }
        if (shown) completing = finish()
    }

    private fun finish() = viewModelScope.launch {
        // Waited for apart: a request blocked on its socket can't be cut short, and must not hold the page past the time.
        val call = viewModelScope.async { persistently(ChatFailedAction.Complete) { api.complete(server) } }
        val named = try {
            withTimeoutOrNull(COMPLETE_MS) { call.await() } ?: throw CloudException(CloudException.Reason.Unreachable)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            mutableState.update { it.copy(completing = false, reconnecting = false, problem = ChatProblem.Complete) }
            return@launch
        } finally {
            call.cancel()
        }
        over = true
        metrics?.completed()
        done?.invoke(named)
    }

    /** Try again, for a problem trying again can help. */
    fun retry(done: (CloudServer) -> Unit) {
        when (state.value.problem) {
            ChatProblem.Read -> {
                mutableState.update { it.copy(problem = null) }
                poll()
            }
            ChatProblem.Step -> mutableState.update { it.copy(problem = null) }
            ChatProblem.Complete -> complete(done)
            else -> Unit
        }
    }

    companion object {
        private const val EMPTY_READ_PAUSE_MS = 1_000L
        /** How long a wait on nothing answerable here lasts before the field is offered. */
        private const val STALL_MS = 10_000L
        /** How long the agent may work with nothing new before the chat is read again. */
        private const val WORKING_PATIENCE_MS = 45_000L
        private const val FIRST_RETRY_MS = 1_000L
        private const val MAX_RETRY_MS = 30_000L
        /** How long Complete is tried before it has failed: the connect flow's own limit for a call. */
        private const val COMPLETE_MS = 30_000L
        /** The most options one answer ticks: the contract's. */
        private const val MAX_PICKS = 8
        /** Failed tries in a row before "Reconnecting…" shows. */
        private const val RECONNECTING_AFTER = 3
    }
}
