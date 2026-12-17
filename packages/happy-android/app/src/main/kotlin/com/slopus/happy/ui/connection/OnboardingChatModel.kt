package com.slopus.happy.ui.connection

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudOnboardingChat
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.OnboardingChatException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** A message on its way, or not delivered: [key] goes with every try, so the server takes it once. [label] is what its bubble says. */
data class PendingChatMessage(val key: String, val message: ChatMessage, val label: String)

/** What didn't go through, said inline under the transcript. */
enum class ChatProblem {
    /** The transcript couldn't be read: Try again reads it again. */
    Read,

    /** The pending message wasn't delivered: Try again sends it again, with the same key. */
    Send,

    /** Complete didn't go through: Try again completes again. */
    Complete,

    /** Past the chat's limits: nothing to try again. */
    Limited,
}

/** The chat as the screen draws it. */
data class OnboardingChatState(
    val items: List<ChatItem> = emptyList(),
    /** Until the first read, working: the agent speaks first. */
    val status: ChatStatus = ChatStatus.Working,
    val input: ChatInput = ChatInput.None,
    val pending: PendingChatMessage? = null,
    val problem: ChatProblem? = null,
    val completing: Boolean = false,
    /** Words the agent wasn't waiting for (`409 not_waiting`), given back to the field once. */
    val returned: String? = null,
)

/** What goes under the transcript now: no input while a message is on its way, or something went wrong, or the chat is completing. */
val OnboardingChatState.shownInput: ChatInput
    get() = if (pending != null || problem != null || completing || status != ChatStatus.Waiting) ChatInput.None else input

/**
 * One server's onboarding chat: reads it, long-polling while [show]n and
 * never otherwise, and sends what the person writes or picks. Outlives a
 * rotation (it is the chat page's ViewModel).
 */
class OnboardingChatModel(private val api: OnboardingChatApi, private val server: String) : ViewModel() {
    private val mutableState = MutableStateFlow(OnboardingChatState())
    val state: StateFlow<OnboardingChatState> = mutableState.asStateFlow()

    private var cursor: String? = null
    private var read = false
    private var shown = false
    private var polling: Job? = null

    /** On screen: reading starts, waiting on the server between answers. */
    fun show() {
        shown = true
        poll()
    }

    /** Off screen: nothing is read until it shows again. */
    fun hide() {
        shown = false
        polling?.cancel()
        polling = null
    }

    /** A read from the cursor, then long polls, until the chat has nothing more to say. */
    private fun poll() {
        polling?.cancel()
        if (!shown || state.value.problem == ChatProblem.Read) return
        polling = viewModelScope.launch {
            while (isActive && state.value.status.speaks) {
                val before = state.value
                val answer = try {
                    // The first read answers at once, so the transcript shows; then each waits for what comes next.
                    api.read(server, cursor, if (read) CloudOnboardingChat.MAX_WAIT else 0)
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

    private fun apply(answer: OnboardingChat) {
        cursor = answer.cursor ?: cursor
        mutableState.update { state ->
            val known = state.items.mapTo(HashSet()) { it.id }
            state.copy(items = state.items + answer.items.filter { it.id !in known }, status = answer.status, input = answer.input)
        }
    }

    /** Sends [text] typed in the field. */
    fun send(text: String) {
        val words = text.trim()
        if (words.isNotEmpty()) send(ChatMessage.Text(words), words)
    }

    /** Sends the option [id], labelled [label]. */
    fun pick(id: String, label: String) = send(ChatMessage.Option(id), label)

    private fun send(message: ChatMessage, label: String) {
        if (state.value.pending != null) return
        mutableState.update { it.copy(pending = PendingChatMessage(java.util.UUID.randomUUID().toString(), message, label), problem = null) }
        deliver()
    }

    private fun deliver() {
        val pending = state.value.pending ?: return
        mutableState.update { it.copy(problem = null) }
        viewModelScope.launch {
            try {
                val answer = api.send(server, pending.key, pending.message)
                mutableState.update { it.copy(pending = null) }
                apply(answer)
            } catch (e: CancellationException) {
                throw e
            } catch (e: OnboardingChatException) {
                when (e.reason) {
                    // Not taken: the words go back to the field, and the transcript says what the agent is doing.
                    OnboardingChatException.Reason.NotWaiting -> mutableState.update {
                        it.copy(pending = null, returned = (pending.message as? ChatMessage.Text)?.text)
                    }
                    OnboardingChatException.Reason.Limited -> mutableState.update { it.copy(problem = ChatProblem.Limited) }
                    else -> mutableState.update { it.copy(problem = ChatProblem.Send) }
                }
            } catch (_: Exception) {
                mutableState.update { it.copy(problem = ChatProblem.Send) }
                return@launch
            }
            // What comes after the message is read from here.
            poll()
        }
    }

    /** The field took the words given back. */
    fun returnedTaken() = mutableState.update { it.copy(returned = null) }

    /** Complete: [done] with the server under its real name, once. */
    fun complete(done: (CloudServer) -> Unit) {
        if (state.value.completing) return
        mutableState.update { it.copy(completing = true, problem = null) }
        viewModelScope.launch {
            val named = try {
                api.complete(server)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.update { it.copy(completing = false, problem = ChatProblem.Complete) }
                return@launch
            }
            done(named)
        }
    }

    /** Try again, for what [OnboardingChatState.problem] says didn't go through. */
    fun retry(done: (CloudServer) -> Unit) {
        when (state.value.problem) {
            ChatProblem.Read -> {
                mutableState.update { it.copy(problem = null) }
                poll()
            }
            ChatProblem.Send -> deliver()
            ChatProblem.Complete -> complete(done)
            ChatProblem.Limited, null -> Unit
        }
    }

    private val ChatStatus.speaks: Boolean get() = this == ChatStatus.Working || this == ChatStatus.Waiting

    companion object {
        private const val EMPTY_READ_PAUSE_MS = 1_000L
    }
}
