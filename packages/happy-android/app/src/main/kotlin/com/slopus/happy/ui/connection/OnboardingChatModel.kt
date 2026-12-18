package com.slopus.happy.ui.connection

import android.content.SharedPreferences
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.OnboardingQuestion
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatSetup
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudOnboardingChat
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.OnboardingChatException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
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

    /** Complete was refused: Try again completes again. */
    Complete,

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
    /** Several tries in a row didn't reach the server: a quiet "Reconnecting…". */
    val reconnecting: Boolean = false,
    val avatar: ChatAvatar? = null,
    val setupUi: com.slopus.happy.genui.RenderDocument? = null,
    val questionUi: OnboardingQuestion? = null,
    val textReplyTo: String? = null,
)

/** What goes under the transcript now: nothing while an answer is on its way, the chat is completing, or something failed for good that isn't the answer's. */
val OnboardingChatState.shownInput: ChatInput
    get() = when {
        pending != null || completing || status != ChatStatus.Waiting || awaiting == null -> ChatInput.None
        problem == ChatProblem.Read || problem == ChatProblem.Limited -> ChatInput.None
        else -> input
    }

/** Free text on a question or offer requires the server to name this exact agent turn.
 * Delta reads can omit it, so validate against the assembled transcript. */
val OnboardingChatState.composerReplyTo: String?
    get() {
        if (pending != null || completing || problem == ChatProblem.Read || problem == ChatProblem.Limited) return null
        if (shownInput is ChatInput.Text) return awaiting
        val anchor = textReplyTo?.takeIf { it.isNotBlank() } ?: return null
        val last = items.lastOrNull() ?: return null
        if (last.role != ChatRole.Agent || anchor != last.id) return null
        return anchor.takeIf { status == ChatStatus.Completable || (shownInput is ChatInput.Options && awaiting == anchor) }
    }

/** Where the answer on its way is kept, so it outlives the process and goes on when the chat opens again. */
interface PendingAnswers {
    fun load(server: String): PendingChatMessage?

    fun save(server: String, pending: PendingChatMessage)

    fun clear(server: String)
}

/** [PendingAnswers] in prefs, one JSON object per server. */
class PrefsPendingAnswers(private val prefs: SharedPreferences) : PendingAnswers {
    override fun load(server: String): PendingChatMessage? {
        val kept = prefs.getString(server, null) ?: return null
        val json = runCatching { Json.parseToJsonElement(kept) as? JsonObject }.getOrNull() ?: return null
        fun text(key: String) = (json[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
        val replyTo = text("reply_to") ?: return null
        val message = text("option_id")?.let { ChatMessage.Option(it) } ?: text("text")?.let { ChatMessage.Text(it) } ?: return null
        return PendingChatMessage(replyTo, message, text("label") ?: (message as? ChatMessage.Text)?.text.orEmpty())
    }

    override fun save(server: String, pending: PendingChatMessage) {
        val fields = mutableMapOf("reply_to" to JsonPrimitive(pending.replyTo), "label" to JsonPrimitive(pending.label))
        when (val message = pending.message) {
            is ChatMessage.Text -> fields["text"] = JsonPrimitive(message.text)
            is ChatMessage.Option -> fields["option_id"] = JsonPrimitive(message.id)
        }
        prefs.edit().putString(server, JsonObject(fields).toString()).apply()
    }

    override fun clear(server: String) {
        prefs.edit().remove(server).apply()
    }

    companion object {
        const val PREFS = "happy-onboarding-chat"
    }
}

/**
 * One server's onboarding chat: reads it, long-polling while [show]n and
 * never otherwise, and sends what the person writes or picks. An answer and
 * Complete are tried again with the same body, without end while shown
 * (1 s, doubling to 30 s, with jitter), until the server answers for good.
 * Outlives a rotation (it is the chat page's ViewModel); the answer on its
 * way outlives the process too ([answers]).
 */
class OnboardingChatModel(
    private val api: OnboardingChatApi,
    private val server: String,
    private val answers: PendingAnswers,
    private val random: Random = Random.Default,
) : ViewModel() {
    private val mutableState = MutableStateFlow(OnboardingChatState(pending = answers.load(server)))
    val state: StateFlow<OnboardingChatState> = mutableState.asStateFlow()

    private var cursor: String? = null
    private var read = false
    private var shown = false
    private var polling: Job? = null
    private var delivering: Job? = null
    private var completing: Job? = null
    private var done: ((CloudServer, ChatSetup?) -> Unit)? = null
    private var target: ChatSetup? = null

    /** On screen: reading starts, and an answer or Complete under way goes on. */
    fun show() {
        shown = true
        poll()
        deliver()
        if (state.value.completing) completing = finish()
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
    private suspend fun <T> persistently(call: suspend () -> T): T {
        var tries = 0
        while (true) {
            try {
                return call().also {
                    // A transport can finish a cancelled long poll after the send's response.
                    currentCoroutineContext().ensureActive()
                    mutableState.update { s -> s.copy(reconnecting = false) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                currentCoroutineContext().ensureActive()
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

    /** A read from the cursor, then long polls, until the chat has nothing more to say. */
    private fun poll() {
        polling?.cancel()
        if (!shown || state.value.pending != null || state.value.problem == ChatProblem.Read) return
        polling = viewModelScope.launch {
            while (isActive && state.value.status.speaks) {
                val before = state.value
                val answer = try {
                    // The first read answers at once, so the transcript shows; then each waits for what comes next.
                    persistently { api.read(server, cursor, if (read) CloudOnboardingChat.MAX_WAIT else 0) }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    mutableState.update { it.copy(problem = ChatProblem.Read) }
                    return@launch
                }
                read = true
                apply(answer)
                // A server that answers at once with nothing new isn't asked again straight away.
                if (state.value.items.size == before.items.size && state.value.status == before.status) delay(EMPTY_READ_PAUSE_MS)
            }
        }
    }

    private fun apply(answer: OnboardingChat, accepted: ChatItem? = null) {
        cursor = answer.cursor ?: cursor
        mutableState.update { state ->
            val known = state.items.mapTo(HashSet()) { it.id }
            val items = state.items + (answer.items + listOfNotNull(accepted)).distinctBy { it.id }.filter { it.id !in known }
            // Settle the pending answer and bind the next question in a single update.
            state.copy(items = items, avatar = answer.avatar, status = answer.status, input = answer.input, awaiting = answer.awaiting, pending = null,
                questionUi = answer.questionUi, textReplyTo = answer.textReplyTo,
                setupUi = answer.setupUi.takeIf { answer.status == ChatStatus.Completable && items.lastOrNull()?.role == ChatRole.Agent })
        }
    }

    fun send(replyTo: String, text: String): Boolean {
        val words = text.trim()
        if (words.isEmpty() || replyTo != state.value.composerReplyTo) return false
        return send(replyTo, ChatMessage.Text(words), words)
    }

    /** The reply target belongs to the rendered row, even if its key and label recur. */
    fun pick(replyTo: String, option: ChatOption) {
        val current = state.value
        val input = current.shownInput as? ChatInput.Options ?: return
        if (replyTo != current.awaiting || option !in input.options) return
        send(replyTo, ChatMessage.Option(option.id), option.label)
    }

    private fun send(replyTo: String, message: ChatMessage, label: String): Boolean {
        val current = state.value
        if (replyTo.isBlank() || !shown || current.pending != null || current.completing) return false
        polling?.cancel()
        val pending = PendingChatMessage(replyTo, message, label)
        answers.save(server, pending)
        mutableState.update { it.copy(pending = pending, problem = it.problem.takeIf { p -> p == ChatProblem.Read }) }
        deliver()
        return true
    }

    /** The answer on its way, tried until the server takes it, moves past it or refuses it for good. */
    private fun deliver() {
        if (!shown || delivering?.isActive == true) return
        val pending = state.value.pending ?: return
        delivering = viewModelScope.launch {
            val answer = try {
                persistently { api.send(server, pending.replyTo, pending.message) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // Final: the answer goes, and the page says why; the input comes back where it can help.
                answers.clear(server)
                val problem = when ((e as? OnboardingChatException)?.reason) {
                    OnboardingChatException.Reason.Limited -> ChatProblem.Limited
                    OnboardingChatException.Reason.InvalidAnswer -> ChatProblem.Invalid
                    OnboardingChatException.Reason.TooLarge -> ChatProblem.TooLong
                    else -> ChatProblem.Gone
                }
                mutableState.update { it.copy(pending = null, problem = problem) }
                poll()
                return@launch
            }
            apply(answer.chat, (answer.outcome as? ChatOutcome.Accepted)?.item)
            answers.clear(server)
            // What comes after the answer is read from here.
            poll()
        }
    }

    /** Complete: [done] with the server under its real name, tried until the server answers. */
    fun complete(offer: String?, action: ChatSetup?, done: (CloudServer, ChatSetup?) -> Unit) {
        val current = state.value
        if (offer != current.items.lastOrNull()?.id) return
        if (current.completing || current.status != ChatStatus.Completable && current.status != ChatStatus.Completed || current.pending != null) return
        if (action != null && (current.setupUi?.elements?.values?.none { (it as? com.slopus.happy.genui.Element.Press)?.connection == action } != false || current.items.lastOrNull()?.role != ChatRole.Agent)) return
        this.done = done
        target = action
        mutableState.update { it.copy(completing = true, problem = null) }
        if (shown) completing = finish()
    }

    private fun finish() = viewModelScope.launch {
        val named = try {
            persistently { api.complete(server) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            mutableState.update { it.copy(completing = false, problem = ChatProblem.Complete) }
            return@launch
        }
        done?.invoke(named, target)
    }

    /** Try again, for a problem trying again can help. */
    fun retry(done: (CloudServer, ChatSetup?) -> Unit) {
        when (state.value.problem) {
            ChatProblem.Read -> {
                mutableState.update { it.copy(problem = null) }
                poll()
            }
            ChatProblem.Complete -> complete(state.value.items.lastOrNull()?.id, target, done)
            else -> Unit
        }
    }

    private val ChatStatus.speaks: Boolean get() = this == ChatStatus.Working || this == ChatStatus.Waiting

    companion object {
        private const val EMPTY_READ_PAUSE_MS = 1_000L
        private const val FIRST_RETRY_MS = 1_000L
        private const val MAX_RETRY_MS = 30_000L
        /** Failed tries in a row before "Reconnecting…" shows. */
        private const val RECONNECTING_AFTER = 3
    }
}
